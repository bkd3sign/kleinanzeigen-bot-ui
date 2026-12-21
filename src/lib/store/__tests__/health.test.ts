// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readJson, writeAtomic } from '../file';
import { storeHealth } from '../health';
import { lowDiskHint, storeHints } from '../health-hints';
import { lockReliable } from '../lock';
import { migrateAll } from '../migrate';
import { REGISTRY } from '../registry';
import { legacyFileOf } from './seed';

let root: string;
const savedBotDir = process.env.BOT_DIR;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-health-'));
  process.env.BOT_DIR = root;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  if (savedBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = savedBotDir;
  fs.rmSync(root, { recursive: true, force: true });
});

const schema = z.object({ n: z.number() });
const layouts: [string, () => string][] = [
  ['single user', () => root],
  [
    'multi user',
    () => {
      const ws = path.join(root, 'users', 'anna');
      fs.mkdirSync(ws, { recursive: true });
      return ws;
    },
  ],
];

/** A file's mtime strictly after the journal line about it, whatever the clock resolution. */
const touchLater = (file: string) => {
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(file, later, later);
};

describe.each(layouts)('storeHealth, %s', (_name, workspaceOf) => {
  it('is empty for a healthy store', () => {
    expect(storeHealth([workspaceOf()], root)).toEqual({ issues: [], lockUnreliable: false });
  });

  it('a failed migration shows until the next run succeeds', async () => {
    const ws = workspaceOf();
    const entry = REGISTRY.filter((e) => e.name === 'ka-drafts');
    fs.mkdirSync(path.dirname(legacyFileOf(ws, 'ka-drafts')), { recursive: true });
    fs.writeFileSync(legacyFileOf(ws, 'ka-drafts'), '{ not json');
    await migrateAll({ botDir: root, workspaces: [ws], entries: entry, settings: [] });

    expect(storeHealth([ws], root).issues).toEqual([expect.objectContaining({ kind: 'migration-failed', name: 'ka-drafts', detail: 'Quelldatei defekt' })]);

    fs.writeFileSync(legacyFileOf(ws, 'ka-drafts'), JSON.stringify({ 'ads/a.yaml': { saved_at: '2026-12-16T10:00:00.000Z', title: 'A' } }));
    await migrateAll({ botDir: root, workspaces: [ws], entries: entry, settings: [] });
    expect(storeHealth([ws], root).issues).toEqual([]);
  });

  it('a file and its backup both broken show as unreadable until the file is written again', () => {
    const ws = workspaceOf();
    const file = path.join(ws, '.data', 'ad-stats', 'current.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ broken');
    fs.writeFileSync(`${file}.bak`, '{ broken too');
    expect(readJson(file, schema)).toBeNull();

    expect(storeHealth([ws], root).issues).toEqual([
      expect.objectContaining({ kind: 'unreadable', name: 'ad-stats', detail: 'file and backup broken, starting empty' }),
    ]);

    writeAtomic(file, '{"n":1}');
    touchLater(file);
    expect(storeHealth([ws], root).issues).toEqual([]);
  });

  it('a failed write shows with its error code until a later write succeeds', () => {
    const ws = workspaceOf();
    const file = path.join(ws, '.data', 'quota.json');
    fs.mkdirSync(`${file}.tmp`, { recursive: true }); // the temp file cannot be created
    expect(() => writeAtomic(file, '{"n":1}')).toThrow();

    expect(storeHealth([ws], root).issues).toEqual([expect.objectContaining({ kind: 'write-failed', name: 'quota', detail: 'EISDIR' })]);

    fs.rmSync(`${file}.tmp`, { recursive: true });
    writeAtomic(file, '{"n":1}');
    touchLater(file);
    expect(storeHealth([ws], root).issues).toEqual([]);
  });

  it('a file that cannot be read shows once in the journal and until it reads again', () => {
    const ws = workspaceOf();
    const file = path.join(ws, '.data', 'quota.json');
    fs.mkdirSync(file, { recursive: true }); // a directory where the file belongs: reading fails with EISDIR
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(file, past, past); // an old file, as after a restore
    expect(() => readJson(file, schema)).toThrow();
    expect(() => readJson(file, schema)).toThrow();
    expect(() => readJson(file, schema)).toThrow();

    const lines = fs.readFileSync(path.join(ws, '.data', 'journal.jsonl'), 'utf-8').trim().split('\n');
    expect(lines.filter((l) => l.includes('read-failed'))).toHaveLength(1);
    expect(storeHealth([ws], root).issues).toEqual([expect.objectContaining({ kind: 'read-failed', name: 'quota', detail: 'EISDIR' })]);

    fs.rmSync(file, { recursive: true });
    fs.writeFileSync(file, '{"n":1}');
    expect(storeHealth([ws], root).issues).toEqual([]);
  });

  it('carries names and codes only, never paths or content', () => {
    const ws = workspaceOf();
    const file = path.join(ws, '.data', 'quota.json');
    fs.mkdirSync(`${file}.tmp`, { recursive: true });
    expect(() => writeAtomic(file, '{"secret":1}')).toThrow();
    const text = JSON.stringify(storeHealth([ws], root));
    expect(text).not.toContain(root);
    expect(text).not.toContain('secret');
  });
});

describe.each(layouts)('failed dual write of a legacy file, %s', (_name, workspaceOf) => {
  it('shows under the dataset until the legacy file is written again', async () => {
    const { dualWriteLegacy } = await import('../legacy/dual-write');
    const ws = workspaceOf();
    fs.mkdirSync(ws, { recursive: true });
    const target = legacyFileOf(ws, 'pending-replacements');
    fs.mkdirSync(target, { recursive: true }); // a directory where the file belongs: the rename fails
    const value = [{ old_id: 1, new_id: 2, title: 'Lampe', at: '2026-12-16T10:00:00.000Z' }];
    dualWriteLegacy('pending-replacements', ws, value);

    expect(storeHealth([ws], root).issues).toEqual([expect.objectContaining({ kind: 'write-failed', name: 'pending-replacements' })]);

    fs.rmSync(target, { recursive: true, force: true });
    dualWriteLegacy('pending-replacements', ws, value);
    touchLater(target);
    expect(storeHealth([ws], root).issues).toEqual([]);
  });
});

describe('lock reliability', () => {
  it('is reliable where exclusive directory creation works, and judged once per root', () => {
    const mkdir = vi.spyOn(fs, 'mkdirSync');
    expect(lockReliable(root)).toBe(true);
    const calls = mkdir.mock.calls.length;
    expect(lockReliable(root)).toBe(true);
    expect(mkdir.mock.calls.length).toBe(calls);
    expect(fs.readdirSync(path.join(root, '.data'))).toEqual([]);
  });

  it('is unreliable where a second exclusive mkdir of the same folder succeeds', () => {
    const shared = path.join(root, 'shared-fs');
    fs.mkdirSync(shared);
    const real = fs.mkdirSync.bind(fs);
    vi.spyOn(fs, 'mkdirSync').mockImplementation(((target: fs.PathLike, options?: fs.MakeDirectoryOptions) => {
      // A filesystem that ignores exclusivity: the second creation of the probe does not throw EEXIST.
      if (String(target).includes('.lock-probe')) return real(target, { recursive: true });
      return real(target, options);
    }) as typeof fs.mkdirSync);
    expect(lockReliable(shared)).toBe(false);
    expect(storeHealth([], shared).lockUnreliable).toBe(true);
  });
});

describe('storeHints', () => {
  const at = '2026-12-17T08:30:00.000Z';
  const one = (kind: 'migration-failed' | 'unreadable' | 'write-failed' | 'read-failed', name: string) =>
    ({ issues: [{ kind, name, at, detail: 'ENOSPC' }], lockUnreliable: false });

  it('says nothing for a healthy store', () => {
    expect(storeHints({ issues: [], lockUnreliable: false })).toEqual([]);
  });

  it('one row per kind of problem, datasets named once, each with one short action', () => {
    const hints = storeHints({
      issues: [
        { kind: 'migration-failed', name: 'quota', at, detail: 'Quelldatei defekt' },
        { kind: 'migration-failed', name: 'quota', at, detail: 'Quelldatei defekt' },
        { kind: 'unreadable', name: 'ad-stats', at, detail: 'file and backup broken, starting empty' },
        { kind: 'write-failed', name: 'jobs', at, detail: 'ENOSPC' },
      ],
      lockUnreliable: true,
    });
    expect(hints).toEqual([
      'Datenübernahme unvollständig: quota (Quelldatei defekt). Alte Datei prüfen oder entfernen, dann App neu starten.',
      'Beschädigte Daten: ad-stats (liegt in .data/broken/). Aus Sicherung zurückkopieren, sonst startet der Datensatz leer.',
      'Speichern fehlgeschlagen: jobs. Speicherplatz und Schreibrechte prüfen.',
      'Dateisperren unzuverlässig (Netzlaufwerk?). Datenordner auf eine lokale Platte legen.',
    ]);
  });

  it('names the refill only for datasets a sync fills again', () => {
    expect(storeHints(one('read-failed', 'settings'))).toEqual(['Nicht lesbar: settings (ENOSPC). Dateirechte von .data/ prüfen.']);
    expect(storeHints(one('unreadable', 'ka-profile'))[0]).toBe('Beschädigte Daten: ka-profile (liegt in .data/broken/). Aus Sicherung zurückkopieren oder neu füllen lassen.');
    const mixed = { issues: [{ kind: 'unreadable' as const, name: 'ka-profile', at, detail: null }, { kind: 'unreadable' as const, name: 'jobs', at, detail: null }], lockUnreliable: false };
    expect(storeHints(mixed)[0]).toMatch(/sonst startet der Datensatz leer\.$/);
  });

  it('words the low-disk row short', () => {
    expect(lowDiskHint('312 MB')).toBe('Wenig Speicherplatz: 312 MB frei. Aufbewahrung unter Datenspeicher verkürzen oder Datenträger vergrößern.');
  });
});
