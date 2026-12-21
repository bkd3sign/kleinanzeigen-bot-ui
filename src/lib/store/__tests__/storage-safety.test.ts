// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataset } from '../dataset';
import { readJson, writeAtomic } from '../file';
import { withFileLock, lockReliable } from '../lock';
import { dualWriteLegacy, updateWithLegacy } from '../legacy/dual-write';
import { migrateAll } from '../migrate';
import { moveUserDatasets } from '../move';
import { REGISTRY } from '../registry';
import { retentionCutoff } from '../retention';
import { getSetting, setSetting } from '../settings';
import { recordJobRun } from '../history';
import { legacyFileOf } from './seed';
import type { Job } from '@/types/bot';

let root: string;
const saved = process.env.BOT_DIR;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-safety-'));
  process.env.BOT_DIR = root;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  if (saved === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = saved;
  fs.rmSync(root, { recursive: true, force: true });
});

const workspaces: [string, () => string][] = [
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

const queue = { entries: [], reserved: ['ads/a.yaml'] };
const journalOf = (ws: string) => JSON.parse(fs.readFileSync(path.join(ws, '.data', 'migration.json'), 'utf-8')).datasets;

describe.each(workspaces)('hand-over that did not finish (%s)', (_n, wsOf) => {
  const entries = () => REGISTRY.filter((e) => e.name === 'publish-queue');

  it('a failed hand-over stays failed after a writer created the dataset, and the legacy file is never overwritten', async () => {
    const ws = wsOf();
    const legacy = legacyFileOf(ws, 'publish-queue');
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(legacy, '{ not json');
    await migrateAll({ botDir: root, workspaces: [ws], entries: entries(), settings: [] });
    expect(journalOf(ws)['publish-queue'].status).toBe('failed');

    await updateWithLegacy('publish-queue', ws, () => queue as never);
    expect(fs.readFileSync(legacy, 'utf-8')).toBe('{ not json');

    const report = await migrateAll({ botDir: root, workspaces: [ws], entries: entries(), settings: [] });
    expect(journalOf(ws)['publish-queue'].status).toBe('failed');
    expect(report.failed).toBe(1);
    expect(fs.readFileSync(legacy, 'utf-8')).toBe('{ not json');
  });

  it('a failed hand-over is logged on every start while it stays failed, and resolves when the legacy file is gone', async () => {
    const ws = wsOf();
    const legacy = legacyFileOf(ws, 'publish-queue');
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(legacy, '{ not json');
    await migrateAll({ botDir: root, workspaces: [ws], entries: entries(), settings: [] });
    await updateWithLegacy('publish-queue', ws, () => queue as never);

    for (let i = 0; i < 2; i++) {
      vi.mocked(console.warn).mockClear();
      await migrateAll({ botDir: root, workspaces: [ws], entries: entries(), settings: [] });
      expect(vi.mocked(console.warn).mock.calls.flat().join('\n')).toContain('publish-queue');
      expect(journalOf(ws)['publish-queue'].status).toBe('failed');
    }

    fs.rmSync(legacy);
    await migrateAll({ botDir: root, workspaces: [ws], entries: entries(), settings: [] });
    expect(journalOf(ws)['publish-queue']).toMatchObject({ status: 'skipped', reason: 'Quelldatei entfernt' });
    expect(dataset('publish-queue', ws).read()).toMatchObject({ reserved: ['ads/a.yaml'] });
    // The hand-over is settled: dual write resumes
    dualWriteLegacy('publish-queue', ws, queue);
    expect(fs.existsSync(legacy)).toBe(true);
  });

  it('a failed hand-over resolves when the legacy file reads cleanly again and the dataset exists', async () => {
    const ws = wsOf();
    const legacy = legacyFileOf(ws, 'publish-queue');
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(legacy, '{ not json');
    await migrateAll({ botDir: root, workspaces: [ws], entries: entries(), settings: [] });
    await updateWithLegacy('publish-queue', ws, () => queue as never);
    fs.writeFileSync(legacy, JSON.stringify({ entries: [], reserved: ['ads/old.yaml'] }));
    await migrateAll({ botDir: root, workspaces: [ws], entries: entries(), settings: [] });
    expect(journalOf(ws)['publish-queue']).toMatchObject({ status: 'skipped', reason: 'Ziel vorhanden' });
    expect(dataset('publish-queue', ws).read()).toMatchObject({ reserved: ['ads/a.yaml'] });
  });

  it('a failed hand-over is retried on the next start and then succeeds', async () => {
    const ws = wsOf();
    const legacy = legacyFileOf(ws, 'publish-queue');
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(legacy, '{ not json');
    await migrateAll({ botDir: root, workspaces: [ws], entries: entries(), settings: [] });
    fs.writeFileSync(legacy, JSON.stringify(queue));
    await migrateAll({ botDir: root, workspaces: [ws], entries: entries(), settings: [] });
    expect(journalOf(ws)['publish-queue'].status).toBe('done');
    expect(dataset('publish-queue', ws).read()).toMatchObject({ reserved: ['ads/a.yaml'] });
  });

  it('a rename that fails half way takes back the files already in place, so the next start redoes the import', async () => {
    const ws = wsOf();
    const stats = REGISTRY.filter((e) => e.name === 'ad-stats');
    const legacy = legacyFileOf(ws, 'ad-stats');
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    const day = (views: number) => ({ views, watchlist: 0, replies: 0 });
    fs.writeFileSync(
      legacy,
      JSON.stringify({
        schema_version: 1,
        ads: { '1': { title: 't', views: 1, watchlist: 0, replies: 0, state: 'active', history: { '2026-10-01': day(1), '2026-11-01': day(2), '2026-12-01': day(3) } } },
      }),
    );
    const real = fs.renameSync.bind(fs);
    let calls = 0;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(from).endsWith('.tmp') && String(from).includes(`${path.sep}ad-stats${path.sep}`) && ++calls === 2) throw new Error('disk gone');
      real(from, to);
    });
    await migrateAll({ botDir: root, workspaces: [ws], entries: stats, settings: [] });
    spy.mockRestore();
    expect(journalOf(ws)['ad-stats'].status).toBe('failed');
    expect(fs.existsSync(path.join(ws, '.data', 'ad-stats', 'current.json'))).toBe(false);
    expect(fs.readdirSync(path.join(ws, '.data', 'ad-stats')).filter((n) => n.endsWith('.json'))).toEqual([]);

    await migrateAll({ botDir: root, workspaces: [ws], entries: stats, settings: [] });
    expect(journalOf(ws)['ad-stats'].status).toBe('done');
  });

  it('dualWriteLegacy leaves the legacy file alone while the hand-over is pending', () => {
    const ws = wsOf();
    const legacy = legacyFileOf(ws, 'publish-queue');
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(legacy, 'only copy');
    fs.mkdirSync(path.join(ws, '.data'), { recursive: true });
    fs.writeFileSync(
      path.join(ws, '.data', 'migration.json'),
      JSON.stringify({ version: 1, datasets: { 'publish-queue': { status: 'pending', count: 1, checksum: 'x', at: new Date().toISOString() } } }),
    );
    dualWriteLegacy('publish-queue', ws, queue);
    expect(fs.readFileSync(legacy, 'utf-8')).toBe('only copy');
  });
});

describe.each(workspaces)('read errors (%s)', (_n, wsOf) => {
  const schema = z.object({ n: z.number() });

  it('an unreadable file is neither quarantined nor replaced; the error is thrown', () => {
    const ws = wsOf();
    const file = path.join(ws, '.data', 'x.json');
    writeAtomic(file, '{"n":1}');
    const real = fs.readFileSync.bind(fs);
    vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (p === file) throw Object.assign(new Error('denied'), { code: 'EACCES' });
      return (real as (...a: unknown[]) => unknown)(p, ...rest);
    }) as typeof fs.readFileSync);
    expect(() => readJson(file, schema)).toThrow('denied');
    vi.restoreAllMocks();
    expect(readJson(file, schema)).toEqual({ n: 1 });
    expect(fs.existsSync(path.join(ws, '.data', 'broken'))).toBe(false);
  });

  it('a settings read error keeps the file and does not answer defaults that would overwrite it', async () => {
    const ws = wsOf();
    await setSetting(ws, 'shipping.reviewIds', [3]);
    const file = path.join(ws, '.data', 'settings.json');
    const real = fs.readFileSync.bind(fs);
    vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (p === file) throw Object.assign(new Error('too many open files'), { code: 'EMFILE' });
      return (real as (...a: unknown[]) => unknown)(p, ...rest);
    }) as typeof fs.readFileSync);
    await expect(setSetting(ws, 'shipping.reviewIds', [4])).rejects.toThrow('too many open files');
    vi.restoreAllMocks();
    expect(getSetting(ws, 'shipping.reviewIds')).toEqual([3]);
    expect(fs.existsSync(path.join(ws, '.data', 'broken'))).toBe(false);
  });

  it('a real parse error still moves the file to broken/', () => {
    const ws = wsOf();
    const file = path.join(ws, '.data', 'x.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ nope');
    expect(readJson(file, schema)).toBeNull();
    expect(fs.readdirSync(path.join(ws, '.data', 'broken'))).toHaveLength(1);
  });
});

describe('a store never creates a workspace', () => {
  const job = { job_id: 'j1', command: 'verify', status: 'completed', started_at: '2026-12-17T10:00:00.000Z', finished_at: '2026-12-17T10:01:00.000Z', exit_code: 0, output: '', user_id: 'u', workspace: '' } as unknown as Job;

  it('writes after the workspace was deleted fail and leave no folder behind', async () => {
    const ws = path.join(root, 'users', 'gone');
    fs.mkdirSync(ws, { recursive: true });
    fs.rmSync(ws, { recursive: true });
    await expect(recordJobRun(ws, job)).rejects.toThrow();
    expect(fs.existsSync(ws)).toBe(false);
    await expect(setSetting(ws, 'shipping.reviewIds', [1])).rejects.toThrow();
    expect(fs.existsSync(ws)).toBe(false);
    await expect(dataset('push-subscriptions', ws).write([] as never)).rejects.toThrow();
    expect(fs.existsSync(ws)).toBe(false);
    expect(() => writeAtomic(path.join(ws, '.data', 'a.json'), '{}')).toThrow();
    expect(fs.existsSync(path.join(root, 'users', 'gone'))).toBe(false);
  });

  it('inside an existing workspace `.data` and below are created', async () => {
    const ws = path.join(root, 'users', 'anna');
    fs.mkdirSync(ws, { recursive: true });
    await setSetting(ws, 'shipping.reviewIds', [1]);
    expect(fs.existsSync(path.join(ws, '.data', 'settings.json'))).toBe(true);
  });
});

describe.each(workspaces)('reputation legacy files (%s)', (_n, wsOf) => {
  it('a symlinked .reputation-history.json or ka-profile.json is not imported', async () => {
    const ws = wsOf();
    const foreign = path.join(root, 'foreign.json');
    fs.writeFileSync(foreign, JSON.stringify([{ date: '2026-12-01', ratingCount: 5, averageRating: 4, followers: 2 }]));
    fs.symlinkSync(foreign, path.join(ws, '.reputation-history.json'));
    // The profile cache is read on its own: its target holds a profile that would give a first entry if it were read
    const foreignProfile = path.join(root, 'foreign-profile.json');
    fs.writeFileSync(foreignProfile, JSON.stringify({ fetchedAt: '2026-12-01T10:00:00.000Z', ratingCount: 5 }));
    fs.mkdirSync(path.join(ws, '.temp'), { recursive: true });
    fs.symlinkSync(foreignProfile, path.join(ws, '.temp', 'ka-profile.json'));
    await migrateAll({ botDir: root, workspaces: [ws], entries: REGISTRY.filter((e) => e.name === 'reputation'), settings: [] });
    expect(dataset('reputation', ws).read()).toBeNull();
  });
});

describe('private modes', () => {
  it('the quarantine copy of a broken legacy file is 0700 / 0600', async () => {
    const legacy = legacyFileOf(root, 'publish-queue');
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(legacy, '{ not json');
    await migrateAll({ botDir: root, workspaces: [root], entries: REGISTRY.filter((e) => e.name === 'publish-queue'), settings: [] });
    const broken = path.join(root, '.data', 'broken');
    expect(fs.statSync(broken).mode & 0o777).toBe(0o700);
    const [copy] = fs.readdirSync(broken);
    expect(fs.statSync(path.join(broken, copy)).mode & 0o777).toBe(0o600);
  });

  it('the data folder a single → multi move creates for the owner is 0700', () => {
    const owner = path.join(root, 'users', 'owner');
    fs.mkdirSync(owner, { recursive: true });
    writeAtomic(path.join(root, '.data', 'publish-queue.json'), '{}');
    moveUserDatasets(root, owner);
    expect(fs.statSync(path.join(owner, '.data')).mode & 0o777).toBe(0o700);
  });

  it('the boot probe creates .data with 0700', () => {
    expect(lockReliable(root)).toBe(true);
    expect(fs.statSync(path.join(root, '.data')).mode & 0o777).toBe(0o700);
  });

  it('the quarantine folder is 0700', () => {
    const file = path.join(root, '.data', 'x.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{ nope');
    readJson(file, z.object({}));
    expect(fs.statSync(path.join(root, '.data', 'broken')).mode & 0o777).toBe(0o700);
  });
});

describe('lock directory', () => {
  it('is removed when the owner file cannot be written', async () => {
    const file = path.join(root, '.data', 'l.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const real = fs.writeFileSync.bind(fs);
    vi.spyOn(fs, 'writeFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (String(p).endsWith(path.join('l.json.lock', 'owner'))) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
      return (real as (...a: unknown[]) => unknown)(p, ...rest);
    }) as typeof fs.writeFileSync);
    await expect(withFileLock(file, () => 1)).rejects.toThrow('full');
    vi.restoreAllMocks();
    expect(fs.existsSync(`${file}.lock`)).toBe(false);
  });
});

describe('retentionCutoff calendar arithmetic', () => {
  const settings = { ads: '1m', account: '1y' };
  it('one month before the 31st lands on the last day of the shorter month', () => {
    expect(retentionCutoff('ads', new Date('2026-03-31T10:00:00.000Z'), settings)?.toISOString()).toBe('2026-02-28T10:00:00.000Z');
    expect(retentionCutoff('ads', new Date('2028-03-31T10:00:00.000Z'), settings)?.toISOString()).toBe('2028-02-29T10:00:00.000Z');
    expect(retentionCutoff('ads', new Date('2026-05-31T10:00:00.000Z'), settings)?.toISOString()).toBe('2026-04-30T10:00:00.000Z');
  });
  it('one year before 29 Feb lands on 28 Feb', () => {
    expect(retentionCutoff('account', new Date('2028-02-29T00:00:00.000Z'), settings)?.toISOString()).toBe('2027-02-28T00:00:00.000Z');
  });
  it('crosses the year boundary and keeps ordinary days', () => {
    expect(retentionCutoff('ads', new Date('2026-01-15T08:00:00.000Z'), settings)?.toISOString()).toBe('2025-12-15T08:00:00.000Z');
    expect(retentionCutoff('account', new Date('2026-12-17T08:00:00.000Z'), settings)?.toISOString()).toBe('2025-12-17T08:00:00.000Z');
  });
});
