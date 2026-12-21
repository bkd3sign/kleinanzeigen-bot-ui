// @vitest-environment node
import { fork } from 'child_process';
import { buildSync } from 'esbuild';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { z } from 'zod';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dataset } from '../dataset';
import { REGISTRY, SETTINGS } from '../registry';
import { prune, pruneGlobal, publishLogFloorHours, retentionCutoff } from '../retention';
import { getSetting, setSetting } from '../settings';
import type { DatasetEntry, Entry } from '../types';
import { LOCK_STALE_MS } from '../lock';
import { WINDOW_HOURS_VALUES } from '../../publish-throttle/limits';

const counterSchema = z.object({ n: z.number() });
type Counter = z.infer<typeof counterSchema>;

let root: string;
let ws: string;
let savedRegistry: DatasetEntry<unknown>[];
const oldBotDir = process.env.BOT_DIR;

const hist = (name: string, group: DatasetEntry<unknown>['group'], extra: Partial<DatasetEntry<unknown>> = {}): DatasetEntry<unknown> => ({
  name,
  scope: 'user',
  group,
  schema: z.unknown(),
  version: 1,
  read: 'users',
  partition: 'month',
  ...extra,
});

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-dataset-'));
  ws = path.join(root, 'users', 'anna');
  fs.mkdirSync(ws, { recursive: true });
  process.env.BOT_DIR = root;
  savedRegistry = [...REGISTRY];
  REGISTRY.push({ name: 'counter', scope: 'global', group: 'fixed', schema: counterSchema, version: 1, read: 'server' });
});
afterEach(() => {
  REGISTRY.splice(0, REGISTRY.length, ...savedRegistry);
  if (oldBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = oldBotDir;
  fs.rmSync(root, { recursive: true, force: true });
});

function bundleFixture(name: string): string {
  const out = path.join(root, `${name}.cjs`);
  buildSync({
    entryPoints: [path.join(__dirname, 'fixtures', name)],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    outfile: out,
    logLevel: 'silent',
  });
  return out;
}

const bundleChild = () => bundleFixture('store-child.ts');

/** A lock directory whose holder died: its heartbeat is older than the stale limit. */
function makeStaleLock(lock: string): void {
  fs.mkdirSync(lock, { recursive: true });
  const owner = path.join(lock, 'owner');
  fs.writeFileSync(owner, 'dead-process');
  const old = new Date(Date.now() - LOCK_STALE_MS - 1000);
  fs.utimesSync(owner, old, old);
}

describe('dataset concurrency', () => {
  it('50 parallel update() calls on one file keep all 50', async () => {
    const counter = dataset<Counter>('counter', ws);
    await Promise.all(Array.from({ length: 50 }, () => counter.update(c => ({ n: (c?.n ?? 0) + 1 }))));
    expect(counter.read()).toEqual({ n: 50 });
  });

  it('keeps both writes when update() calls overlap across two processes', async () => {
    const child = fork(bundleChild(), [], {
      env: { ...process.env, BOT_DIR: root, CHILD_WS: ws, CHILD_COUNT: '40' },
      stdio: 'ignore',
    });
    const exited = new Promise<number | null>(resolve => child.on('exit', resolve));
    const counter = dataset<Counter>('counter', ws);
    for (let i = 0; i < 40; i++) await counter.update(c => ({ n: (c?.n ?? 0) + 1 }));
    expect(await exited).toBe(0);
    expect(counter.read()).toEqual({ n: 80 });
  }, 60_000);

  it('takes over a stale lock after 10 s', async () => {
    const counter = dataset<Counter>('counter', ws);
    const lock = path.join(root, '.data', 'counter.json.lock');
    makeStaleLock(lock);
    await expect(counter.update(() => ({ n: 7 }))).resolves.toEqual({ n: 7 });
    expect(fs.existsSync(lock)).toBe(false);
  });

  it('waits for a live lock until it is released', async () => {
    const counter = dataset<Counter>('counter', ws);
    const lock = path.join(root, '.data', 'counter.json.lock');
    fs.mkdirSync(lock, { recursive: true });
    fs.writeFileSync(path.join(lock, 'owner'), 'other-process');
    let done = false;
    const pending = counter.update(() => ({ n: 1 })).then(v => {
      done = true;
      return v;
    });
    await new Promise(r => setTimeout(r, 150));
    expect(done).toBe(false);
    fs.rmSync(lock, { recursive: true });
    await expect(pending).resolves.toEqual({ n: 1 });
  });

  it('two takeover contenders and a third acquirer never hold the lock together', async () => {
    const file = path.join(root, '.data', 'shared.json');
    const log = path.join(root, 'holders.log');
    makeStaleLock(`${file}.lock`);
    const script = bundleFixture('lock-child.ts');
    const rounds = 6;
    const exits = [0, 1, 2].map(() => {
      const child = fork(script, [], {
        env: { ...process.env, LOCK_FILE: file, LOCK_LOG: log, LOCK_ROUNDS: String(rounds) },
        stdio: 'ignore',
      });
      return new Promise<number | null>(resolve => child.on('exit', resolve));
    });
    expect(await Promise.all(exits)).toEqual([0, 0, 0]);
    const lines = fs.readFileSync(log, 'utf-8').trim().split('\n');
    expect(lines).toHaveLength(3 * rounds * 2);
    let holder: string | null = null;
    for (const line of lines) {
      const [event, pid] = line.split(' ');
      if (event === 'start') {
        expect(holder).toBeNull();
        holder = pid;
      } else {
        expect(holder).toBe(pid);
        holder = null;
      }
    }
  }, 90_000);

  it('kill mid-write leaves the previous file readable', async () => {
    const child = fork(bundleChild(), [], {
      env: { ...process.env, BOT_DIR: root, CHILD_WS: ws, CHILD_MODE: 'spin' },
      stdio: 'ignore',
    });
    await new Promise<void>(resolve => child.once('message', () => resolve()));
    await new Promise(r => setTimeout(r, 400));
    const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
    child.kill('SIGKILL');
    await exited;
    const value = dataset<Counter>('counter', ws).read();
    expect(value?.n).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(root, '.data', 'broken'))).toBe(false);
  }, 30_000);

  it('a throwing update() releases the lock for the next one', async () => {
    const counter = dataset<Counter>('counter', ws);
    await expect(
      counter.update(() => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    await expect(counter.update(() => ({ n: 2 }))).resolves.toEqual({ n: 2 });
    expect(fs.existsSync(path.join(root, '.data', 'counter.json.lock'))).toBe(false);
  });

  it('parallel setSetting calls are serialized', async () => {
    await Promise.all(['1m', '3m', '6m', '1y'].map(v => setSetting(ws, 'storage.retention.ads', v)));
    expect(getSetting<string>(ws, 'storage.retention.ads')).toBe('1y');
  });
});

describe('dataset versions', () => {
  it('newer version on disk is read and never written', async () => {
    const file = path.join(root, '.data', 'counter.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const raw = `${JSON.stringify({ name: 'counter', version: 5, value: { n: 3 } })}\n`;
    fs.writeFileSync(file, raw);
    const counter = dataset<Counter>('counter', ws);
    expect(counter.read()).toEqual({ n: 3 });
    await expect(counter.update(c => ({ n: (c?.n ?? 0) + 1 }))).rejects.toThrow(/newer version/);
    await expect(counter.write({ n: 9 })).rejects.toThrow(/newer version/);
    expect(fs.readFileSync(file, 'utf-8')).toBe(raw);
  });

  it('migrates older documents step by step on read', () => {
    REGISTRY.push({
      name: 'migrated',
      scope: 'global',
      group: 'fixed',
      schema: z.object({ total: z.number() }),
      version: 2,
      migrate: { 1: v => ({ total: (v as { n: number }).n }) },
      read: 'server',
    });
    const file = path.join(root, '.data', 'migrated.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ name: 'migrated', version: 1, value: { n: 4 } }));
    expect(dataset<{ total: number }>('migrated', ws).read()).toEqual({ total: 4 });
  });
});

describe('month partitions', () => {
  const at = (iso: string): Entry<number> => ({ at: iso, value: 1 });

  it('writes month files, current.json and summaries; range reads across months', async () => {
    REGISTRY.push(
      hist('hist', 'ads', {
        summarize: (month, entries) => ({ month, count: entries.length }),
      }),
    );
    const ds = dataset<{ latest: number }, number>('hist', ws);
    await ds.append([at('2026-10-31T10:00:00.000Z'), at('2026-11-02T10:00:00.000Z'), at('2026-11-03T10:00:00.000Z')]);
    await ds.update(() => ({ latest: 3 }));
    await ds.summarize('2026-11');
    const dir = path.join(ws, '.data', 'hist');
    expect(fs.readdirSync(dir).filter(n => !n.endsWith('.lock')).sort()).toEqual([
      '2026-10.json',
      '2026-11.json',
      '2026-11.summary.json',
      'current.json',
    ]);
    expect(ds.read()).toEqual({ latest: 3 });
    expect(ds.range('2026-10-31', '2026-11-02').map(e => e.at)).toEqual(['2026-10-31T10:00:00.000Z', '2026-11-02T10:00:00.000Z']);
    expect(JSON.parse(fs.readFileSync(path.join(dir, '2026-11.summary.json'), 'utf-8')).summary).toEqual({ month: '2026-11', count: 2 });
  });

  it('uses the codec of the entry for month files', async () => {
    REGISTRY.push(
      hist('coded', 'ads', {
        codec: {
          encodeMonth: (entries, meta) => ({ version: meta.version, days: entries.map(e => [e.at, e.value]) }),
          decodeMonth: raw => (raw as { days: [string, number][] }).days.map(([a, value]) => ({ at: a, value })),
        },
      }),
    );
    const ds = dataset<null, number>('coded', ws);
    await ds.append([{ at: '2026-11-02', value: 5 }]);
    expect(JSON.parse(fs.readFileSync(path.join(ws, '.data', 'coded', '2026-11.json'), 'utf-8'))).toEqual({
      version: 1,
      days: [['2026-11-02', 5]],
    });
    expect(ds.range('2026-11-01', '2026-11-30')).toEqual([{ at: '2026-11-02', value: 5 }]);
  });

  describe('prune', () => {
    const now = new Date('2026-12-16T12:00:00.000Z');
    const seed = async (name: string) => {
      const ds = dataset<null, number>(name, ws);
      await ds.append([
        at('2026-07-05T10:00:00.000Z'),
        at('2026-08-20T10:00:00.000Z'),
        at('2026-09-10T10:00:00.000Z'),
        at('2026-09-20T10:00:00.000Z'),
        at('2026-11-01T10:00:00.000Z'),
      ]);
      await ds.summarize('2026-07');
      return ds;
    };

    it('prune removes whole months before the cutoff and trims the boundary month', async () => {
      REGISTRY.push(hist('hist', 'ads', { summarize: (m, e) => ({ m, n: e.length }) }));
      const ds = await seed('hist');
      await setSetting(ws, 'storage.retention.ads', '3m'); // cutoff 2026-09-16
      const report = await prune(ws, now);
      expect(report.removedFiles).toEqual([path.join('.data', 'hist', '2026-07.json'), path.join('.data', 'hist', '2026-08.json')]);
      expect(report.trimmed).toEqual([{ file: path.join('.data', 'hist', '2026-09.json'), removed: 1 }]);
      expect(report.entriesRemoved).toBe(3);
      expect(ds.range('2026-01-01', '2026-12-31').map(e => e.at)).toEqual(['2026-09-20T10:00:00.000Z', '2026-11-01T10:00:00.000Z']);
      expect(fs.existsSync(path.join(ws, '.data', 'hist', '2026-07.summary.json'))).toBe(false);
      expect(fs.existsSync(path.join(ws, '.data', 'hist', '2026-09.summary.json'))).toBe(true);
    });

    it('uses the account setting for the account group and keeps everything when unlimited', async () => {
      REGISTRY.push(hist('acct', 'account'));
      const ds = await seed('acct');
      expect((await prune(ws, now)).entriesRemoved).toBe(0);
      await setSetting(ws, 'storage.retention.account', '1m');
      expect((await prune(ws, now)).entriesRemoved).toBe(5); // cutoff 2026-11-16
      expect(ds.range('2026-01-01', '2026-12-31')).toHaveLength(0);
    });

    it('a fixed dataset is never pruned', async () => {
      REGISTRY.push(hist('fixed-sample', 'fixed'));
      const ds = await seed('fixed-sample');
      await setSetting(ws, 'storage.retention.ads', '1m');
      await setSetting(ws, 'storage.retention.account', '1m');
      expect(await prune(ws, now)).toEqual({ removedFiles: [], trimmed: [], entriesRemoved: 0 });
      expect(ds.range('2026-01-01', '2026-12-31')).toHaveLength(5);
    });

    it('function data follows its own floor, not the settings', async () => {
      REGISTRY.push(hist('sample-log', 'function', { ttlMs: 60 * 24 * 3600_000 }));
      const ds = await seed('sample-log');
      await setSetting(ws, 'storage.retention.ads', '1m');
      await prune(ws, now); // cutoff 2026-10-17 from ttlMs
      expect(ds.range('2026-01-01', '2026-12-31').map(e => e.at)).toEqual(['2026-11-01T10:00:00.000Z']);
    });

    it('prune(ws) leaves global datasets to pruneGlobal(botDir)', async () => {
      REGISTRY.push(hist('shared-hist', 'ads', { scope: 'global' }));
      const ds = await seed('shared-hist');
      await setSetting(ws, 'storage.retention.ads', '3m');
      expect((await prune(ws, now)).entriesRemoved).toBe(0);
      expect(ds.range('2026-01-01', '2026-12-31')).toHaveLength(5);
      expect((await pruneGlobal(root, now)).entriesRemoved).toBe(3);
      expect(ds.range('2026-01-01', '2026-12-31')).toHaveLength(2);
    });
  });
});

describe('retention values', () => {
  const settings = { ads: '1y', account: 'unlimited' };
  const now = new Date('2026-12-16T12:00:00.000Z');

  it('maps options to cutoffs per group', () => {
    expect(retentionCutoff('ads', now, settings)?.toISOString()).toBe('2025-12-16T12:00:00.000Z');
    expect(retentionCutoff('ads', now, { ...settings, ads: '6m' })?.toISOString()).toBe('2026-06-16T12:00:00.000Z');
    expect(retentionCutoff('account', now, settings)).toBeNull();
    expect(retentionCutoff('account', now, { ...settings, account: '5y' })?.toISOString()).toBe('2021-12-16T12:00:00.000Z');
    expect(retentionCutoff('fixed', now, { ads: '1m', account: '1m' })).toBeNull();
    expect(retentionCutoff('function', now, { ads: '1m', account: '1m' })).toBeNull();
  });

  it('registers the retention settings with their defaults', () => {
    expect(SETTINGS.find(s => s.key === 'storage.retention.ads')?.default).toBe('1y');
    expect(SETTINGS.find(s => s.key === 'storage.retention.account')?.default).toBe('unlimited');
  });

  it('publishLogFloorHours() >= Math.max(...WINDOW_HOURS_VALUES)', () => {
    expect(publishLogFloorHours()).toBeGreaterThanOrEqual(Math.max(...WINDOW_HOURS_VALUES));
    expect(publishLogFloorHours()).toBe(Math.max(...WINDOW_HOURS_VALUES) + 1);
  });
});
