// @vitest-environment node
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dataset, valueFile } from '../dataset';
import { withFileLock } from '../lock';
import { migrateAll } from '../migrate';
import { REGISTRY } from '../registry';
import { retentionCutoff } from '../retention';
import { getSetting, setSetting } from '../settings';
import { legacyFileOf } from './seed';

// Store guarantees that cut across files: a write during the migration, cleanup coverage of the registry,
// files written by a newer app version.

let root: string;
const savedBotDir = process.env.BOT_DIR;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-guarantees-'));
  process.env.BOT_DIR = root;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  if (savedBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = savedBotDir;
  fs.rmSync(root, { recursive: true, force: true });
});

const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const journalOf = (ws: string) => JSON.parse(fs.readFileSync(path.join(ws, '.data', 'migration.json'), 'utf-8')).datasets as Record<string, { status: string; reason?: string }>;
const writeFile = (file: string, content: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
};

const AT = '2026-12-16T10:00:00.000Z';

describe.each([
  ['single user', () => root],
  ['multi user', () => path.join(root, 'users', 'anna')],
])('a store write while the migration runs, %s', (_layout, workspaceOf) => {
  it('waits for the migration, sees its result and is not lost', async () => {
    const ws = workspaceOf();
    const entry = REGISTRY.find((e) => e.name === 'ka-drafts')!;
    writeFile(legacyFileOf(ws, 'ka-drafts'), { 'ads/old.yaml': { saved_at: AT, title: 'Old' } });

    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const holder = withFileLock(valueFile(entry, ws), () => held);
    // The migration reads the legacy file of `ws` right before it asks for the lock; the write is issued after that,
    // so both queue behind the holder in that order.
    let reachedRead!: () => void;
    const atRead = new Promise<void>((r) => (reachedRead = r));
    const legacy = entry.legacy!;
    const probed = {
      ...entry,
      legacy: {
        ...legacy,
        read: (w: string) => {
          if (w === ws) reachedRead();
          return legacy.read!(w);
        },
      },
    };
    const migration = migrateAll({ botDir: root, workspaces: [ws], entries: [probed], settings: [] });
    await atRead;
    let seen: unknown = 'not called';
    const write = dataset<Record<string, unknown>>('ka-drafts', ws).update((cur) => {
      seen = cur;
      return { ...cur, 'ads/new.yaml': { saved_at: AT, title: 'New' } };
    });
    await Promise.resolve();
    expect(seen).toBe('not called');

    release();
    await holder;
    await Promise.all([migration, write]);

    expect(seen).toEqual({ 'ads/old.yaml': { saved_at: AT, title: 'Old' } });
    expect(dataset('ka-drafts', ws).read()).toEqual({
      'ads/old.yaml': { saved_at: AT, title: 'Old' },
      'ads/new.yaml': { saved_at: AT, title: 'New' },
    });
    expect(journalOf(ws)['ka-drafts'].status).toBe('done');
  });
});

describe('registry coverage by the cleanup', () => {
  const NOW = new Date('2026-12-17T00:00:00.000Z');
  const periods = { ads: '1y', account: '1y' };

  it('every month-partitioned dataset is pruned by a retention period, a time floor or a maximum', () => {
    const unpruned = REGISTRY.filter((e) => e.partition === 'month').filter((e) => {
      const byPeriod = retentionCutoff(e.group, NOW, periods) !== null;
      const byMax = typeof e.keep === 'object' && e.keep.max !== undefined;
      return !byPeriod && !byMax && e.ttlMs === undefined;
    });
    expect(unpruned.map((e) => e.name)).toEqual([]);
  });
});

describe.each([
  ['single user', () => root],
  ['multi user', () => path.join(root, 'users', 'anna')],
])('files written by a newer app version, %s', (_layout, workspaceOf) => {
  it('a newer settings file stays readable and is never written; a migration into it fails without touching it', async () => {
    const ws = workspaceOf();
    const file = path.join(ws, '.data', 'settings.json');
    writeFile(file, { version: 2, values: { 'shipping.reviewIds': [7] }, revisions: {} });
    const legacy = path.join(ws, '.push-quota-warn.json');
    writeFile(legacy, { 'https://push.example/e1': 90 });
    const before = sha(file);
    const legacyBefore = sha(legacy);

    expect(getSetting(ws, 'shipping.reviewIds')).toEqual([7]);
    await expect(setSetting(ws, 'shipping.reviewIds', [8])).rejects.toThrow('newer version');
    const report = await migrateAll({ botDir: root, workspaces: [ws], entries: [] });

    expect(report.failed).toBeGreaterThanOrEqual(1);
    expect(journalOf(ws)['push.quotaWarn'].status).toBe('failed');
    expect(sha(file)).toBe(before);
    expect(sha(legacy)).toBe(legacyBefore);
    expect(fs.readFileSync(path.join(ws, '.data', 'journal.jsonl'), 'utf-8')).toContain('newer-version-not-written');
  });

  it.each(['quota', 'price-suggestions'])('a legacy stats file of a newer version is skipped for %s and left alone', async (name) => {
    const ws = workspaceOf();
    const legacy = legacyFileOf(ws, name);
    writeFile(legacy, { schema_version: 2, ads: {}, quota: { fetched_at: AT, buckets: [] } });
    const before = sha(legacy);
    await migrateAll({ botDir: root, workspaces: [ws], entries: REGISTRY.filter((e) => e.name === name), settings: [] });
    expect(journalOf(ws)[name]).toMatchObject({ status: 'skipped', reason: 'Neuere Version' });
    expect(dataset(name, ws).read()).toBeNull();
    expect(sha(legacy)).toBe(before);
  });
});
