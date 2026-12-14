import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { readQueue, enqueue, removeFromQueue, writeQueue, recordPublished, readPublishLog } from '../store';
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

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-store-'));
  ws = path.join(dir, 'users', 'alice');
  fs.mkdirSync(ws, { recursive: true });
  process.env.BOT_DIR = dir;
});

afterEach(() => {
  vi.restoreAllMocks();
  if (prevBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = prevBotDir;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('queue', () => {
  it('returns an empty state when no file exists', () => {
    expect(readQueue(ws)).toEqual({ entries: [], reserved: [] });
  });

  it('enqueue dedupes by file', () => {
    expect(enqueue(ws, [entry('ad_1/ad.yaml'), entry('ad_1/ad.yaml')])).toEqual({ added: 1, existing: 1 });
    expect(enqueue(ws, [entry('ad_1/ad.yaml'), entry('ad_2/ad.yaml')])).toEqual({ added: 1, existing: 1 });
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual(['ad_1/ad.yaml', 'ad_2/ad.yaml']);
  });

  it('stores paths NFC and dedupes NFD against NFC', () => {
    const nfd = 'Möbel/ad.yaml'.normalize('NFD');
    const nfc = 'Möbel/ad.yaml'.normalize('NFC');
    expect(enqueue(ws, [entry(nfd)])).toEqual({ added: 1, existing: 0 });
    expect(enqueue(ws, [entry(nfc)])).toEqual({ added: 0, existing: 1 });
    expect(readQueue(ws).entries[0].file).toBe(nfc);
    expect(removeFromQueue(ws, [nfd])).toBe(1);
    expect(readQueue(ws).entries).toEqual([]);
  });

  it('removeFromQueue counts only removed entries and keeps stop and reserved', () => {
    writeQueue(ws, {
      entries: [entry('a.yaml'), entry('b.yaml')],
      stop: { reason: 'quota', since: '2026-12-13T10:00:00.000Z', used: 5, limit: 5 },
      reserved: ['r.yaml'],
    });
    expect(removeFromQueue(ws, ['a.yaml', 'missing.yaml'])).toBe(1);
    const state = readQueue(ws);
    expect(state.entries.map((e) => e.file)).toEqual(['b.yaml']);
    expect(state.stop?.reason).toBe('quota');
    expect(state.reserved).toEqual(['r.yaml']);
  });

  it('treats corrupt JSON as empty and warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fs.mkdirSync(path.join(ws, '.temp'), { recursive: true });
    fs.writeFileSync(path.join(ws, '.temp', 'publish-queue.json'), '{ not json');
    expect(readQueue(ws)).toEqual({ entries: [], reserved: [] });
    expect(warn).toHaveBeenCalled();
  });

  it('leaves no temp files behind after writing', () => {
    enqueue(ws, [entry('a.yaml')]);
    expect(fs.readdirSync(path.join(ws, '.temp'))).toEqual(['publish-queue.json']);
  });
});

describe('publish log', () => {
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const logFile = () => path.join(dir, '.temp', 'publish-log.json');

  it('prunes records older than 6 hours on write', () => {
    recordPublished({ at: hoursAgo(7), workspace: ws, count: 1 });
    recordPublished({ at: hoursAgo(5), workspace: ws, count: 2 });
    recordPublished({ at: hoursAgo(0), workspace: ws, count: 3 });
    const stored = JSON.parse(fs.readFileSync(logFile(), 'utf-8'));
    expect(stored.map((r: { count: number }) => r.count)).toEqual([2, 3]);
  });
});

describe('queue entry quota flag', () => {
  it('defaults inGeneralQuota to true for entries written before the flag existed', () => {
    fs.mkdirSync(path.join(ws, '.temp'), { recursive: true });
    const { inGeneralQuota: _omit, ...old } = entry('a.yaml');
    fs.writeFileSync(path.join(ws, '.temp', 'publish-queue.json'), JSON.stringify({ entries: [old, { ...entry('b.yaml'), inGeneralQuota: false }], reserved: [] }));
    expect(readQueue(ws).entries.map((e) => e.inGeneralQuota)).toEqual([true, false]);
  });

  it('defaults keepOld to false for entries written before the flag existed and keeps a stored true', () => {
    fs.mkdirSync(path.join(ws, '.temp'), { recursive: true });
    const { keepOld: _omit, ...old } = entry('a.yaml');
    fs.writeFileSync(path.join(ws, '.temp', 'publish-queue.json'), JSON.stringify({ entries: [old, { ...entry('b.yaml'), keepOld: true }], reserved: [] }));
    expect(readQueue(ws).entries.map((e) => e.keepOld)).toEqual([false, true]);
  });
});

describe('failure and malformed data', () => {
  const queueFile = () => path.join(ws, '.temp', 'publish-queue.json');

  it('keeps the old file and leaves no temp file when the rename fails', () => {
    enqueue(ws, [entry('a.yaml')]);
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('disk gone');
    });
    expect(() => enqueue(ws, [entry('b.yaml')])).toThrow('disk gone');
    vi.restoreAllMocks();
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual(['a.yaml']);
    expect(fs.readdirSync(path.join(ws, '.temp'))).toEqual(['publish-queue.json']);
  });

  it('drops queue entries without a string file and non-string reserved items, with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fs.mkdirSync(path.dirname(queueFile()), { recursive: true });
    fs.writeFileSync(
      queueFile(),
      JSON.stringify({ entries: [entry('ok.yaml'), null, 7, { file: 3 }], reserved: ['r.yaml', 1, null] }),
    );
    const state = readQueue(ws);
    expect(state.entries.map((e) => e.file)).toEqual(['ok.yaml']);
    expect(state.reserved).toEqual(['r.yaml']);
    expect(warn).toHaveBeenCalled();
  });

  it('drops log records with an unparsable date or a non-finite count, with a warning', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const at = new Date().toISOString();
    fs.mkdirSync(path.join(dir, '.temp'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.temp', 'publish-log.json'),
      JSON.stringify([
        { at, workspace: ws, count: 2 },
        { at: 'garbage', workspace: ws, count: 1 },
        { at, workspace: ws, count: 'x' },
        { at, workspace: ws, count: null },
        null,
      ]),
    );
    expect(readPublishLog()).toEqual([{ at, workspace: ws, count: 2 }]);
    expect(warn).toHaveBeenCalled();
  });

  it('warns on a read error other than a missing file', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fs.mkdirSync(queueFile(), { recursive: true });
    expect(readQueue(ws)).toEqual({ entries: [], reserved: [] });
    expect(warn).toHaveBeenCalled();
  });

  it('does not warn when the file is simply missing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    readQueue(ws);
    expect(warn).not.toHaveBeenCalled();
  });

  it('writeQueue stores entries and reserved paths NFC', () => {
    const nfd = 'Möbel/ad.yaml'.normalize('NFD');
    writeQueue(ws, { entries: [entry(nfd)], reserved: [nfd] });
    const stored = JSON.parse(fs.readFileSync(queueFile(), 'utf-8'));
    expect(stored.entries[0].file).toBe(nfd.normalize('NFC'));
    expect(stored.reserved[0]).toBe(nfd.normalize('NFC'));
  });

  it('enqueue skips files of a running batch', () => {
    writeQueue(ws, { entries: [], reserved: ['run.yaml'] });
    expect(enqueue(ws, [entry('run.yaml'), entry('new.yaml')])).toEqual({ added: 1, existing: 1 });
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual(['new.yaml']);
  });

  it('drops entries a planner would choke on, so one bad file cannot break the other accounts', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const good = entry('ok.yaml');
    const { enqueuedAt: _at, ...noTime } = entry('no-time.yaml');
    fs.mkdirSync(path.dirname(queueFile()), { recursive: true });
    fs.writeFileSync(queueFile(), JSON.stringify({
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
    }));
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual(['ok.yaml', 'fine.yaml']);
  });

  it('drops a stop with an unknown reason or detail and keeps a valid one', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fs.mkdirSync(path.dirname(queueFile()), { recursive: true });
    fs.writeFileSync(queueFile(), JSON.stringify({ entries: [], reserved: [], stop: { reason: 'weird', since: '2026-12-13T10:00:00.000Z' } }));
    expect(readQueue(ws).stop).toBeUndefined();
    fs.writeFileSync(queueFile(), JSON.stringify({ entries: [], reserved: [], stop: { reason: 'failed', detail: 'boom', since: '2026-12-13T10:00:00.000Z' } }));
    expect(readQueue(ws).stop).toBeUndefined();
    fs.writeFileSync(queueFile(), JSON.stringify({ entries: [], reserved: [], stop: { reason: 'failed', detail: 'login', since: '2026-12-13T10:00:00.000Z' } }));
    expect(readQueue(ws).stop).toMatchObject({ reason: 'failed', detail: 'login' });
  });

  it('keeps the admin pause and drops a malformed one', () => {
    fs.mkdirSync(path.dirname(queueFile()), { recursive: true });
    fs.writeFileSync(queueFile(), JSON.stringify({ entries: [], reserved: [], adminPaused: { since: '2026-12-13T10:00:00.000Z' } }));
    expect(readQueue(ws).adminPaused).toEqual({ since: '2026-12-13T10:00:00.000Z' });
    fs.writeFileSync(queueFile(), JSON.stringify({ entries: [], reserved: [], adminPaused: true }));
    expect(readQueue(ws).adminPaused).toBeUndefined();
  });
});
