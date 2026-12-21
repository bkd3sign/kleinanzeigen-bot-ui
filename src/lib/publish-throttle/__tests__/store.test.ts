import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { readQueue, enqueue, removeFromQueue, writeQueue, recordPublished, readPublishLog, prunePublishLog } from '../store';
import { recordsInWindow } from '../plan';
import { publishLogFloorHours } from '@/lib/store/retention';
import { legacyFileOf, seedDataset } from '@/lib/store/__tests__/seed';
import type { QueueEntry } from '@/types/publish-throttle';

let dir: string;
let ws: string;
const prevBotDir = process.env.BOT_DIR;

const entry = (file: string): QueueEntry => ({
  file,
  kind: 'due',
  enqueuedAt: '2026-12-13T10:00:00.000Z',
  feesConfirmed: false,
  inGeneralQuota: true,
  keepOld: false,
  source: 'manual',
});

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-store-'));
  ws = path.join(dir, 'users', 'alice');
  fs.mkdirSync(ws, { recursive: true });
  process.env.BOT_DIR = dir;
});

afterEach(async () => {
  vi.restoreAllMocks();
  if (prevBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = prevBotDir;
  fs.rmSync(dir, { recursive: true, force: true });
});

const queueFile = () => path.join(ws, '.data', 'publish-queue.json');
const storedQueue = () => JSON.parse(fs.readFileSync(queueFile(), 'utf-8')).value;

describe('queue', () => {
  it('returns an empty state when no file exists', async () => {
    expect(readQueue(ws)).toEqual({ entries: [], reserved: [] });
  });

  it('enqueue dedupes by file', async () => {
    expect(await enqueue(ws, [entry('ad_1/ad.yaml'), entry('ad_1/ad.yaml')])).toEqual({ added: 1, existing: 1 });
    expect(await enqueue(ws, [entry('ad_1/ad.yaml'), entry('ad_2/ad.yaml')])).toEqual({ added: 1, existing: 1 });
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual(['ad_1/ad.yaml', 'ad_2/ad.yaml']);
  });

  it('stores paths NFC and dedupes NFD against NFC', async () => {
    const nfd = 'Möbel/ad.yaml'.normalize('NFD');
    const nfc = 'Möbel/ad.yaml'.normalize('NFC');
    expect(await enqueue(ws, [entry(nfd)])).toEqual({ added: 1, existing: 0 });
    expect(await enqueue(ws, [entry(nfc)])).toEqual({ added: 0, existing: 1 });
    expect(readQueue(ws).entries[0].file).toBe(nfc);
    expect(await removeFromQueue(ws, [nfd])).toBe(1);
    expect(readQueue(ws).entries).toEqual([]);
  });

  it('removeFromQueue counts only removed entries and keeps stop and reserved', async () => {
    await writeQueue(ws, {
      entries: [entry('a.yaml'), entry('b.yaml')],
      stop: { reason: 'quota', since: '2026-12-13T10:00:00.000Z', used: 5, limit: 5 },
      reserved: ['r.yaml'],
    });
    expect(await removeFromQueue(ws, ['a.yaml', 'missing.yaml'])).toBe(1);
    const state = readQueue(ws);
    expect(state.entries.map((e) => e.file)).toEqual(['b.yaml']);
    expect(state.stop?.reason).toBe('quota');
    expect(state.reserved).toEqual(['r.yaml']);
  });

  it('treats a corrupt file as empty, moves it aside and warns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fs.mkdirSync(path.dirname(queueFile()), { recursive: true });
    fs.writeFileSync(queueFile(), '{ not json');
    expect(readQueue(ws)).toEqual({ entries: [], reserved: [] });
    expect(warn).toHaveBeenCalled();
    expect(fs.readdirSync(path.join(ws, '.data', 'broken'))).toHaveLength(1);
  });

  it('leaves no temp files behind after writing', async () => {
    await enqueue(ws, [entry('a.yaml')]);
    expect(fs.readdirSync(path.join(ws, '.data')).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('a read after an awaited write sees that write', async () => {
    await writeQueue(ws, { entries: [entry('a.yaml')], reserved: [] });
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual(['a.yaml']);
  });

  it('two overlapping updates both land, in the order they were issued', async () => {
    const first = enqueue(ws, [entry('a.yaml')]);
    const second = enqueue(ws, [entry('b.yaml')]);
    await Promise.all([first, second]);
    expect(storedQueue().entries.map((e: QueueEntry) => e.file)).toEqual(['a.yaml', 'b.yaml']);
  });
});

describe('publish log', () => {
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const logFile = () => path.join(dir, '.data', 'publish-log.json');
  const storedLog = (): { count: number }[] => JSON.parse(fs.readFileSync(logFile(), 'utf-8')).value;

  it('publish log kept at least publishLogFloorHours()', async () => {
    const floor = publishLogFloorHours();
    await recordPublished({ at: hoursAgo(floor + 0.5), workspace: ws, count: 1 });
    await recordPublished({ at: hoursAgo(floor - 0.5), workspace: ws, count: 2 });
    await recordPublished({ at: hoursAgo(1), workspace: ws, count: 3 });
    await recordPublished({ at: hoursAgo(0), workspace: ws, count: 4 });
    expect(storedLog().map((r) => r.count)).toEqual([2, 3, 4]);
    expect(readPublishLog().map((r) => r.count)).toEqual([2, 3, 4]);
  });

  it('lives once per installation in BOT_DIR, also for a user workspace', async () => {
    await recordPublished({ at: hoursAgo(0), workspace: ws, count: 1 });
    expect(fs.existsSync(logFile())).toBe(true);
    expect(fs.existsSync(path.join(ws, '.data', 'publish-log.json'))).toBe(false);
  });

  it('prunePublishLog drops records of rejected workspaces and rewrites only when something goes', async () => {
    await recordPublished({ at: hoursAgo(0), workspace: ws, count: 1 });
    await recordPublished({ at: hoursAgo(0), workspace: '/gone', count: 2 });
    const before = fs.statSync(logFile()).mtimeMs;
    expect(await prunePublishLog(() => true)).toBe(0);
    expect(fs.statSync(logFile()).mtimeMs).toBe(before);
    expect(await prunePublishLog((w) => w === ws)).toBe(1);
    expect(storedLog().map((r) => r.count)).toEqual([1]);
  });
});

describe('queue entry quota flag', () => {
  it('defaults inGeneralQuota to true for entries written before the flag existed', async () => {
    const { inGeneralQuota: _omit, ...old } = entry('a.yaml');
    seedDataset(ws, 'publish-queue', { entries: [old, { ...entry('b.yaml'), inGeneralQuota: false }], reserved: [] });
    expect(readQueue(ws).entries.map((e) => e.inGeneralQuota)).toEqual([true, false]);
  });

  it('defaults keepOld to false for entries written before the flag existed and keeps a stored true', async () => {
    const { keepOld: _omit, ...old } = entry('a.yaml');
    seedDataset(ws, 'publish-queue', { entries: [old, { ...entry('b.yaml'), keepOld: true }], reserved: [] });
    expect(readQueue(ws).entries.map((e) => e.keepOld)).toEqual([false, true]);
  });
});

describe('failure and malformed data', () => {
  it('keeps the old file and leaves no temp file when the rename fails', async () => {
    await enqueue(ws, [entry('a.yaml')]);
    const rename = fs.renameSync.bind(fs);
    // Only the dataset write fails; the file kept for a rollback is written on its own.
    vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (String(to).includes(`${path.sep}.data${path.sep}`)) throw new Error('disk gone');
      rename(from, to);
    });
    await expect(enqueue(ws, [entry('b.yaml')])).rejects.toThrow('disk gone');
    vi.restoreAllMocks();
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual(['a.yaml']);
    expect(fs.readdirSync(path.join(ws, '.data')).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('drops queue entries without a string file and non-string reserved items, with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    seedDataset(ws, 'publish-queue', { entries: [entry('ok.yaml'), null, 7, { file: 3 }], reserved: ['r.yaml', 1, null] });
    const state = readQueue(ws);
    expect(state.entries.map((e) => e.file)).toEqual(['ok.yaml']);
    expect(state.reserved).toEqual(['r.yaml']);
    expect(warn).toHaveBeenCalled();
  });

  it('drops log records with an unparsable date or a non-finite count, with a warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const at = new Date().toISOString();
    seedDataset(ws, 'publish-log', [
      { at, workspace: ws, count: 2 },
      { at: 'garbage', workspace: ws, count: 1 },
      { at, workspace: ws, count: 'x' },
      { at, workspace: ws, count: null },
      null,
    ]);
    expect(readPublishLog()).toEqual([{ at, workspace: ws, count: 2 }]);
    expect(warn).toHaveBeenCalled();
  });

  it('throws on a read error other than a missing file instead of answering an empty queue', async () => {
    fs.mkdirSync(queueFile(), { recursive: true });
    expect(() => readQueue(ws)).toThrow(/EISDIR/);
  });

  it('does not warn when the file is simply missing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    readQueue(ws);
    expect(warn).not.toHaveBeenCalled();
  });

  it('writeQueue stores entries and reserved paths NFC', async () => {
    const nfd = 'Möbel/ad.yaml'.normalize('NFD');
    await writeQueue(ws, { entries: [entry(nfd)], reserved: [nfd] });
    const stored = storedQueue();
    expect(stored.entries[0].file).toBe(nfd.normalize('NFC'));
    expect(stored.reserved[0]).toBe(nfd.normalize('NFC'));
  });

  it('enqueue skips files of a running batch', async () => {
    await writeQueue(ws, { entries: [], reserved: ['run.yaml'] });
    expect(await enqueue(ws, [entry('run.yaml'), entry('new.yaml')])).toEqual({ added: 1, existing: 1 });
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual(['new.yaml']);
  });

  it('drops entries a planner would choke on, so one bad file cannot break the other accounts', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const good = entry('ok.yaml');
    const { enqueuedAt: _at, ...noTime } = entry('no-time.yaml');
    seedDataset(ws, 'publish-queue', {
      entries: [
        good, noTime,
        { ...entry('bad-expiry.yaml'), expiresOn: 5 },
        { ...entry('bad-kind.yaml'), kind: 'old' },
        { ...entry('bad-source.yaml'), source: 'robot' },
        { ...entry('bad-fees.yaml'), feesConfirmed: 'yes' },
        { ...entry('bad-rejections.yaml'), rejections: '2' },
        { ...entry('fine.yaml'), expiresOn: '2026-12-31', rejections: 1 },
      ],
      reserved: [],
    });
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual(['ok.yaml', 'fine.yaml']);
  });

  it('drops a stop with an unknown reason or detail and keeps a valid one', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    seedDataset(ws, 'publish-queue', { entries: [], reserved: [], stop: { reason: 'weird', since: '2026-12-13T10:00:00.000Z' } });
    expect(readQueue(ws).stop).toBeUndefined();
    seedDataset(ws, 'publish-queue', { entries: [], reserved: [], stop: { reason: 'failed', detail: 'boom', since: '2026-12-13T10:00:00.000Z' } });
    expect(readQueue(ws).stop).toBeUndefined();
    seedDataset(ws, 'publish-queue', { entries: [], reserved: [], stop: { reason: 'failed', detail: 'login', since: '2026-12-13T10:00:00.000Z' } });
    expect(readQueue(ws).stop).toMatchObject({ reason: 'failed', detail: 'login' });
  });

  it('keeps the admin pause and drops a malformed one', async () => {
    seedDataset(ws, 'publish-queue', { entries: [], reserved: [], adminPaused: { since: '2026-12-13T10:00:00.000Z' } });
    expect(readQueue(ws).adminPaused).toEqual({ since: '2026-12-13T10:00:00.000Z' });
    seedDataset(ws, 'publish-queue', { entries: [], reserved: [], adminPaused: true });
    expect(readQueue(ws).adminPaused).toBeUndefined();
  });
});

describe('dual write for a rollback', () => {
  it('writes the previous release the queue file in its format, mode 0600', async () => {
    await writeQueue(ws, { entries: [entry('a.yaml')], reserved: ['r.yaml'] });
    const file = legacyFileOf(ws, 'publish-queue');
    expect(file).toBe(path.join(ws, '.temp', 'publish-queue.json'));
    expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toMatchObject({ entries: [{ file: 'a.yaml' }], reserved: ['r.yaml'] });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.statSync(queueFile()).mode & 0o777).toBe(0o600);
  });

  it('keeps the legacy file in step with every dataset write', async () => {
    await enqueue(ws, [entry('a.yaml')]);
    await removeFromQueue(ws, ['a.yaml']);
    expect(JSON.parse(fs.readFileSync(legacyFileOf(ws, 'publish-queue'), 'utf-8')).entries).toEqual([]);
  });

  // The previous release's reader of the publish log (its `readPublishLog`, copied as it was): a missing or
  // unparsable file is an empty log, malformed records are dropped.
  const previousReleaseReadLog = (file: string): { at: string; workspace: string; count: number }[] => {
    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
    } catch {
      return [];
    }
    const valid = (item: unknown): boolean => typeof item === 'object' && item !== null
      && Number.isFinite(Date.parse((item as { at: string }).at)) && Number.isFinite((item as { count: number }).count) && typeof (item as { count: unknown }).count === 'number';
    return Array.isArray(raw) ? raw.filter(valid) : [];
  };

  it('previous release reads the dual-written publish log and counts today\'s runs', async () => {
    const now = new Date();
    const ago = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
    await recordPublished({ at: ago(5), workspace: ws, count: 2 });
    await recordPublished({ at: ago(2), workspace: ws, count: 3 });
    await recordPublished({ at: ago(0.5), workspace: '/other', count: 4 });
    const file = legacyFileOf(ws, 'publish-log');
    expect(file).toBe(path.join(dir, '.temp', 'publish-log.json'));
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    const log = previousReleaseReadLog(file);
    // The planner of the previous release counts what lies inside its window, per account and for everyone.
    const sixHours = 6 * 3600_000;
    expect(recordsInWindow(log, sixHours, now, ws).reduce((sum, r) => sum + r.count, 0)).toBe(5);
    expect(recordsInWindow(log, sixHours, now).reduce((sum, r) => sum + r.count, 0)).toBe(9);
    expect(log).toEqual(readPublishLog());
  });
});
