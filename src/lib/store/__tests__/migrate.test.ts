// @vitest-environment node
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { valueFile } from '../dataset';
import { withFileLock } from '../lock';
import { migrateAll as migrateEverything, removeLeftoverTmpEverywhere } from '../migrate';
import { LegacyNewerError } from '../types';
import type { MigrateOptions } from '../migrate';
import type { DatasetEntry } from '../types';
import type { MockInstance } from 'vitest';

// This suite is about datasets: the settings keys (their own suite: migrate-settings.test.ts) stay out of it
const migrateAll = (opts: MigrateOptions = {}) => migrateEverything({ settings: [], ...opts });

let root: string;
let warn: MockInstance;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-migrate-'));
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  fs.rmSync(root, { recursive: true, force: true });
});

function readLegacy(file: string) {
  return (ws: string): unknown => {
    let text: string;
    try {
      text = fs.readFileSync(path.join(ws, file), 'utf-8');
    } catch {
      return null;
    }
    const raw = JSON.parse(text) as { version?: number };
    if ((raw.version ?? 1) > 1) throw new LegacyNewerError();
    return raw;
  };
}

const alpha: DatasetEntry<unknown> = {
  name: 'alpha',
  scope: 'user',
  group: 'function',
  schema: z.object({ items: z.array(z.number()) }),
  version: 1,
  read: 'users',
  legacy: {
    file: '.alpha.json',
    read: readLegacy('.alpha.json'),
    toTarget: raw => ({ items: (raw as { items: number[] }).items }),
    count: raw => (raw as { items: number[] }).items.length,
  },
};

/** Legacy `{ history: { '<date>': n }, latest }` becomes daily entries plus a current value. */
const hist: DatasetEntry<unknown> = {
  name: 'hist',
  scope: 'user',
  group: 'ads',
  schema: z.object({ latest: z.number() }),
  version: 1,
  read: 'users',
  partition: 'month',
  mode: 0o600,
  legacy: {
    file: '.hist.json',
    read: readLegacy('.hist.json'),
    toTarget: raw => {
      const r = raw as { history: Record<string, number>; latest: number };
      return { current: { latest: r.latest }, entries: Object.entries(r.history).map(([at, value]) => ({ at, value })) };
    },
    count: raw => Object.keys((raw as { history: object }).history).length,
    countTarget: t => (t as { entries: unknown[] }).entries.length,
  },
};

const glob: DatasetEntry<unknown> = {
  name: 'glob',
  scope: 'global',
  group: 'fixed',
  schema: z.object({ items: z.array(z.number()) }),
  version: 1,
  read: 'server',
  legacy: { ...alpha.legacy, file: '.glob.json', read: readLegacy('.glob.json') },
};

const ENTRIES = [alpha, hist, glob];

const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const writeLegacy = (ws: string, file: string, doc: unknown) => {
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(path.join(ws, file), typeof doc === 'string' ? doc : JSON.stringify(doc));
};
const journalOf = (ws: string) => JSON.parse(fs.readFileSync(path.join(ws, '.data', 'migration.json'), 'utf-8')) as {
  version: number;
  datasets: Record<string, { status: string; count: number; checksum: string; reason?: string }>;
};
const targetOf = (ws: string, name: string) => JSON.parse(fs.readFileSync(path.join(ws, '.data', `${name}.json`), 'utf-8'));

/** Every file under `dir` with size and mtime, for "nothing was written" checks. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = `${fs.statSync(p).size}:${fs.statSync(p).mtimeMs}`;
    }
  };
  walk(dir);
  return out;
}

const layouts: [string, () => { bot: string; workspaces: string[] }][] = [
  ['single-user', () => ({ bot: root, workspaces: [root] })],
  [
    'multi-user',
    () => {
      const workspaces = [root, path.join(root, 'users', 'anna'), path.join(root, 'users', 'ben')];
      for (const ws of workspaces) fs.mkdirSync(ws, { recursive: true });
      return { bot: root, workspaces };
    },
  ],
];

describe.each(layouts)('migrateAll (%s)', (_name, layout) => {
  it('legacy only: target equals the legacy content and the legacy file stays byte-identical', async () => {
    const { bot, workspaces } = layout();
    const user = workspaces[workspaces.length - 1];
    writeLegacy(user, '.alpha.json', { items: [1, 2, 3] });
    writeLegacy(user, '.hist.json', { latest: 7, history: { '2026-11-30': 1, '2026-12-01': 2, '2026-12-02': 3 } });
    writeLegacy(bot, '.glob.json', { items: [9] });
    const before = [sha(path.join(user, '.alpha.json')), sha(path.join(user, '.hist.json')), sha(path.join(bot, '.glob.json'))];

    const report = await migrateAll({ botDir: bot, workspaces, entries: ENTRIES });

    expect(targetOf(user, 'alpha')).toMatchObject({ name: 'alpha', version: 1, value: { items: [1, 2, 3] } });
    expect(targetOf(bot, 'glob').value).toEqual({ items: [9] });
    expect(journalOf(user).datasets.alpha).toMatchObject({ status: 'done', count: 3 });
    expect(journalOf(user).datasets.alpha.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(journalOf(bot).datasets.glob).toMatchObject({ status: 'done', count: 1 });
    expect([sha(path.join(user, '.alpha.json')), sha(path.join(user, '.hist.json')), sha(path.join(bot, '.glob.json'))]).toEqual(before);
    expect(report.failed).toBe(0);
    expect(report.migrated).toBe(3);
  });

  it('keeps UTC history keys 1:1 and splits them into month files', async () => {
    const { bot, workspaces } = layout();
    const user = workspaces[workspaces.length - 1];
    writeLegacy(user, '.hist.json', { latest: 7, history: { '2026-12-01': 2, '2026-11-30': 1, '2026-12-02': 3 } });
    await migrateAll({ botDir: bot, workspaces, entries: [hist] });

    const month = (m: string) => JSON.parse(fs.readFileSync(path.join(user, '.data', 'hist', `${m}.json`), 'utf-8')) as { entries: { at: string; value: number }[] };
    expect(month('2026-11').entries).toEqual([{ at: '2026-11-30', value: 1 }]);
    expect(month('2026-12').entries).toEqual([
      { at: '2026-12-01', value: 2 },
      { at: '2026-12-02', value: 3 },
    ]);
    const current = path.join(user, '.data', 'hist', 'current.json');
    expect(JSON.parse(fs.readFileSync(current, 'utf-8')).value).toEqual({ latest: 7 });
    expect(fs.statSync(current).mode & 0o777).toBe(0o600);
    expect(journalOf(user).datasets.hist).toMatchObject({ status: 'done', count: 3 });
  });

  it('both exist: the target wins and nothing is touched', async () => {
    const { bot, workspaces } = layout();
    const user = workspaces[workspaces.length - 1];
    writeLegacy(user, '.alpha.json', { items: [1] });
    fs.mkdirSync(path.join(user, '.data'), { recursive: true });
    const target = `${JSON.stringify({ name: 'alpha', version: 1, value: { items: [5, 5] } })}\n`;
    fs.writeFileSync(path.join(user, '.data', 'alpha.json'), target);

    await migrateAll({ botDir: bot, workspaces, entries: [alpha] });

    expect(fs.readFileSync(path.join(user, '.data', 'alpha.json'), 'utf-8')).toBe(target);
    expect(journalOf(user).datasets.alpha).toMatchObject({ status: 'skipped', reason: 'Ziel vorhanden' });
  });

  it('target only or nothing at all: skipped, no target created', async () => {
    const { bot, workspaces } = layout();
    await migrateAll({ botDir: bot, workspaces, entries: [alpha, hist] });
    for (const ws of workspaces) {
      expect(fs.existsSync(path.join(ws, '.data', 'alpha.json'))).toBe(false);
      expect(fs.existsSync(path.join(ws, '.data', 'hist'))).toBe(false);
    }
    expect(journalOf(bot).datasets.alpha).toMatchObject({ status: 'skipped', reason: 'keine Quelldatei' });
  });

  it('legacy with a newer version is skipped and left alone', async () => {
    const { bot, workspaces } = layout();
    const user = workspaces[workspaces.length - 1];
    writeLegacy(user, '.alpha.json', { version: 2, items: [1] });
    await migrateAll({ botDir: bot, workspaces, entries: [alpha] });
    expect(fs.existsSync(path.join(user, '.data', 'alpha.json'))).toBe(false);
    expect(journalOf(user).datasets.alpha).toMatchObject({ status: 'skipped', reason: 'Neuere Version' });
  });

  it('quarantines a broken legacy file and migrates the others', async () => {
    const { bot, workspaces } = layout();
    const user = workspaces[workspaces.length - 1];
    writeLegacy(user, '.alpha.json', '{"items": [1, 2');
    writeLegacy(user, '.hist.json', { latest: 1, history: { '2026-12-01': 1 } });
    const brokenSha = sha(path.join(user, '.alpha.json'));

    const report = await migrateAll({ botDir: bot, workspaces, entries: [alpha, hist] });

    expect(journalOf(user).datasets.alpha).toMatchObject({ status: 'failed', reason: 'Quelldatei defekt' });
    expect(journalOf(user).datasets.hist.status).toBe('done');
    expect(fs.existsSync(path.join(user, '.data', 'alpha.json'))).toBe(false);
    expect(sha(path.join(user, '.alpha.json'))).toBe(brokenSha);
    const copies = fs.readdirSync(path.join(user, '.data', 'broken'));
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatch(/^alpha-[0-9a-f]{12}\.json$/);
    expect(sha(path.join(user, '.data', 'broken', copies[0]))).toBe(brokenSha);
    expect(report.failed).toBe(1);
    expect(warn).toHaveBeenCalledWith('[Kompatibilität] alpha: Übernahme abgebrochen (Quelldatei defekt)');

    // A second start neither quarantines again, nor rewrites the journal, nor logs the same failure again.
    const before = snapshot(user);
    warn.mockClear();
    await migrateAll({ botDir: bot, workspaces, entries: [alpha, hist] });
    expect(snapshot(user)).toEqual(before);
    expect(warn.mock.calls.map((c: unknown[]) => String(c[0])).filter(l => l.includes('Übernahme abgebrochen'))).toEqual([]);

    // The same failure with changed legacy content is logged again.
    writeLegacy(user, '.alpha.json', '{"items": [1, 3');
    await migrateAll({ botDir: bot, workspaces, entries: [alpha, hist] });
    expect(warn).toHaveBeenCalledWith('[Kompatibilität] alpha: Übernahme abgebrochen (Quelldatei defekt)');
  });

  it('a schema-invalid legacy file counts as broken', async () => {
    const { bot, workspaces } = layout();
    const user = workspaces[workspaces.length - 1];
    writeLegacy(user, '.alpha.json', { items: ['x'] });
    await migrateAll({ botDir: bot, workspaces, entries: [alpha] });
    expect(journalOf(user).datasets.alpha).toMatchObject({ status: 'failed', reason: 'Quelldatei ungültig' });
    expect(fs.existsSync(path.join(user, '.data', 'alpha.json'))).toBe(false);
  });

  it('a count mismatch keeps the legacy file in use and leaves no temp files', async () => {
    const { bot, workspaces } = layout();
    const user = workspaces[workspaces.length - 1];
    writeLegacy(user, '.alpha.json', { items: [1, 2] });
    const lossy: DatasetEntry<unknown> = {
      ...alpha,
      legacy: { ...alpha.legacy, countTarget: () => 1 },
    };
    const report = await migrateAll({ botDir: bot, workspaces, entries: [lossy] });
    expect(journalOf(user).datasets.alpha).toMatchObject({ status: 'failed', reason: 'Zählung weicht ab' });
    expect(fs.readdirSync(path.join(user, '.data'))).not.toContain('alpha.json');
    expect(fs.readdirSync(path.join(user, '.data')).filter(n => n.endsWith('.tmp'))).toEqual([]);
    expect(report.failed).toBe(1);
  });

  it('a second run writes nothing', async () => {
    const { bot, workspaces } = layout();
    const user = workspaces[workspaces.length - 1];
    writeLegacy(user, '.alpha.json', { items: [1, 2, 3] });
    writeLegacy(user, '.hist.json', { latest: 7, history: { '2026-12-01': 2 } });
    writeLegacy(bot, '.glob.json', { items: [9] });
    await migrateAll({ botDir: bot, workspaces, entries: ENTRIES });
    const before = snapshot(root);
    await new Promise(r => setTimeout(r, 15));
    warn.mockClear();
    const again = await migrateAll({ botDir: bot, workspaces, entries: ENTRIES });
    expect(snapshot(root)).toEqual(before);
    expect(again.migrated).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('crash after dataset 3 resumes and finishes once', async () => {
    const { bot, workspaces } = layout();
    for (const ws of workspaces) {
      writeLegacy(ws, '.alpha.json', { items: [1] });
      writeLegacy(ws, '.hist.json', { latest: 1, history: { '2026-12-01': 1 } });
    }
    writeLegacy(bot, '.glob.json', { items: [9] });
    let handled = 0;
    await expect(
      migrateAll({
        botDir: bot,
        workspaces,
        entries: ENTRIES,
        afterDataset: () => {
          if (++handled === 3) throw new Error('crash');
        },
      }),
    ).rejects.toThrow('crash');

    const firstTarget = path.join(bot, '.data', 'alpha.json');
    expect(fs.existsSync(firstTarget)).toBe(true);
    const mtime = fs.statSync(firstTarget).mtimeMs;
    await new Promise(r => setTimeout(r, 15));

    const resumed = await migrateAll({ botDir: bot, workspaces, entries: ENTRIES });
    expect(resumed.migrated).toBe(workspaces.length * 2 + 1 - 3);
    expect(fs.statSync(firstTarget).mtimeMs).toBe(mtime);
    for (const ws of workspaces) {
      expect(journalOf(ws).datasets.alpha.status).toBe('done');
      expect(journalOf(ws).datasets.hist.status).toBe('done');
    }
    expect(journalOf(bot).datasets.glob.status).toBe('done');
  });

  it('an interrupted write (journal pending, partial target) is redone from the legacy file', async () => {
    const { bot, workspaces } = layout();
    const user = workspaces[workspaces.length - 1];
    writeLegacy(user, '.alpha.json', { items: [4, 5] });
    fs.mkdirSync(path.join(user, '.data'), { recursive: true });
    fs.writeFileSync(path.join(user, '.data', 'alpha.json'), '{"name":"alpha","vers');
    fs.writeFileSync(
      path.join(user, '.data', 'migration.json'),
      JSON.stringify({ version: 1, datasets: { alpha: { status: 'pending', count: 2, checksum: 'x', at: '2026-12-16T00:00:00.000Z' } } }),
    );
    await migrateAll({ botDir: bot, workspaces, entries: [alpha] });
    expect(targetOf(user, 'alpha').value).toEqual({ items: [4, 5] });
    expect(journalOf(user).datasets.alpha.status).toBe('done');
  });

  it('logs one line per workspace', async () => {
    const { bot, workspaces } = layout();
    const user = workspaces[workspaces.length - 1];
    writeLegacy(user, '.alpha.json', { items: [1] });
    await migrateAll({ botDir: bot, workspaces, entries: [alpha] });
    const lines = warn.mock.calls.map((c: unknown[]) => c[0]).filter((l: unknown) => String(l).startsWith('[Kompatibilität] ') && String(l).includes('Datensätze'));
    expect(lines).toEqual(['[Kompatibilität] 1 Datensätze übernommen, 0 Fehler']);
  });
});

describe('migrateAll concurrency and housekeeping', () => {
  it('a store write holding the lock is waited for and wins over the legacy file', async () => {
    writeLegacy(root, '.alpha.json', { items: [1] });
    const file = valueFile(alpha, root);
    let release!: () => void;
    const held = new Promise<void>(r => (release = r));
    const holder = withFileLock(file, async () => {
      await held;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify({ name: 'alpha', version: 1, value: { items: [8] } })}\n`);
    });
    const run = migrateAll({ botDir: root, workspaces: [root], entries: [alpha] });
    await new Promise(r => setTimeout(r, 100));
    expect(fs.existsSync(file)).toBe(false);
    release();
    await holder;
    await run;
    expect(targetOf(root, 'alpha').value).toEqual({ items: [8] });
    expect(journalOf(root).datasets.alpha.status).toBe('skipped');
  });

  it('a newer journal version is left alone', async () => {
    writeLegacy(root, '.alpha.json', { items: [1] });
    fs.mkdirSync(path.join(root, '.data'), { recursive: true });
    const journal = JSON.stringify({ version: 2, datasets: {} });
    fs.writeFileSync(path.join(root, '.data', 'migration.json'), journal);
    await migrateAll({ botDir: root, workspaces: [root], entries: [alpha] });
    expect(fs.readFileSync(path.join(root, '.data', 'migration.json'), 'utf-8')).toBe(journal);
    expect(fs.existsSync(path.join(root, '.data', 'alpha.json'))).toBe(false);
  });

  it('removes stale temp files in .data and its dataset folders, keeps young ones', () => {
    const dir = path.join(root, '.data', 'hist');
    fs.mkdirSync(dir, { recursive: true });
    const stale = path.join(root, '.data', 'alpha.json.tmp');
    const staleMonth = path.join(dir, '2026-12.json.tmp');
    const young = path.join(dir, 'current.json.tmp');
    for (const f of [stale, staleMonth, young]) fs.writeFileSync(f, 'x');
    const old = new Date(Date.now() - 10 * 60_000);
    fs.utimesSync(stale, old, old);
    fs.utimesSync(staleMonth, old, old);
    removeLeftoverTmpEverywhere([root]);
    expect(fs.existsSync(stale)).toBe(false);
    expect(fs.existsSync(staleMonth)).toBe(false);
    expect(fs.existsSync(young)).toBe(true);
  });
});
