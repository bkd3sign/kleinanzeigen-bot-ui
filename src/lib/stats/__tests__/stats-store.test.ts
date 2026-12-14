import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchKaAds } = vi.hoisted(() => ({ fetchKaAds: vi.fn() }));
vi.mock('@/lib/ka/management-api', async (importOriginal) => ({ ...(await importOriginal<object>()), fetchKaAds }));

import { fetchAdStats, loadStats, updateKaState } from '../stats-fetcher';

const FILE = '.ad-stats.json';
const SUGGESTION = { recommended: 120, min: 90, max: 150, offers: 14, for_input: 'abc', fetched_at: '2026-12-10T10:00:00.000Z' };
const CURRENT = { views: 5, watchlist: 1, replies: 0, state: 'active', activated_at: null, expires_at: null };

let dir: string;
const write = (workspace: string, data: unknown) => fs.writeFileSync(path.join(workspace, FILE), JSON.stringify(data));
const read = (workspace: string) => JSON.parse(fs.readFileSync(path.join(workspace, FILE), 'utf-8'));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stats-store-'));
  fetchKaAds.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('stats file formats', () => {
  it('migrates an array history on load and writes it back date-keyed with a version', async () => {
    const original = { last_updated: '2026-01-01T00:00:00Z', ads: { 1: { current: CURRENT, history: [{ at: '2026-01-01T08:00:00Z', views: 3 }] } } };
    write(dir, original);

    expect(loadStats(dir).ads['1'].history).toEqual({ '2026-01-01': { views: 3, watchlist: 0, replies: 0, state: 'unknown', expires_at: null } });
    expect(await updateKaState(dir, () => {})).toBe(true);

    const saved = read(dir);
    expect(saved.schema_version).toBe(1);
    expect(Object.keys(saved.ads['1'].history)).toEqual(['2026-01-01']);
    expect(loadStats(dir).ads['1'].current.views).toBe(5);
    expect(JSON.parse(fs.readFileSync(path.join(dir, `${FILE}.bak`), 'utf-8'))).toEqual(original);
  });

  it('round-trips a date-keyed file without a version and keeps the first backup', async () => {
    const original = { last_updated: 'x', ads: { 2: { current: CURRENT, history: { '2026-02-01': { views: 1, watchlist: 0, replies: 0, state: 'active', expires_at: null } } } } };
    write(dir, original);
    expect(loadStats(dir).schema_version).toBe(1);

    await updateKaState(dir, (stats) => { stats.ads['2'].current.views = 9; });
    await updateKaState(dir, (stats) => { stats.ads['2'].current.views = 10; });

    expect(read(dir).ads['2'].current.views).toBe(10);
    expect(JSON.parse(fs.readFileSync(path.join(dir, `${FILE}.bak`), 'utf-8'))).toEqual(original);
  });

  it('keeps no backup for a file that already has the current version', async () => {
    write(dir, { schema_version: 1, last_updated: 'x', ads: {} });
    await updateKaState(dir, () => {});
    expect(fs.existsSync(path.join(dir, `${FILE}.bak`))).toBe(false);
  });

  it('creates the file for a workspace without one', async () => {
    await updateKaState(dir, (stats) => { stats.last_updated = 'now'; });
    expect(read(dir)).toMatchObject({ last_updated: 'now', schema_version: 1, ads: {} });
  });

  it('reads a newer format but never writes it', async () => {
    const future = { schema_version: 2, last_updated: 'x', ads: { 3: { current: CURRENT, history: {}, surprise: true } } };
    write(dir, future);

    expect(loadStats(dir).ads['3'].current.views).toBe(5);
    expect(await updateKaState(dir, (stats) => { stats.ads['3'].current.views = 99; })).toBe(false);
    expect(read(dir)).toEqual(future);
    expect(fs.existsSync(path.join(dir, `${FILE}.bak`))).toBe(false);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('[stats]'));
    expect(vi.mocked(console.warn).mock.calls[0][0]).toContain('newer format');
  });
});

describe('updateKaState', () => {
  it('runs concurrent changes one after another on the latest file', async () => {
    write(dir, { schema_version: 1, last_updated: 'x', ads: { 1: { current: { ...CURRENT, views: 0 }, history: {} } } });
    await Promise.all([1, 2, 3].map(() => updateKaState(dir, (stats) => { stats.ads['1'].current.views += 1; })));
    expect(read(dir).ads['1'].current.views).toBe(3);
  });

  it('skips the write when the change returns false', async () => {
    write(dir, { schema_version: 1, last_updated: 'before', ads: {} });
    expect(await updateKaState(dir, (stats) => { stats.last_updated = 'after'; return false; })).toBe(false);
    expect(read(dir).last_updated).toBe('before');
  });

  it('keeps single-user (workspace = BOT_DIR) and multi-user workspaces apart', async () => {
    const botDir = dir;
    const userDir = path.join(dir, 'users', 'alice');
    fs.mkdirSync(userDir, { recursive: true });
    vi.stubEnv('BOT_DIR', botDir);
    await Promise.all([
      updateKaState(botDir, (stats) => { stats.last_updated = 'single'; }),
      updateKaState(userDir, (stats) => { stats.last_updated = 'multi'; }),
    ]);
    vi.unstubAllEnvs();
    expect(read(botDir).last_updated).toBe('single');
    expect(read(userDir).last_updated).toBe('multi');
  });
});

describe('fetchAdStats keeps sections it does not own', () => {
  const ad = { id: 7, title: 'Rad', price: '', category: '', imageCount: 0, viewCount: 42, watchCount: 2, replies: 1, state: 'active' };

  it('rebuilds current and history but keeps price_suggestion and unknown keys', async () => {
    write(dir, {
      schema_version: 1,
      last_updated: 'old',
      ads: {
        7: { current: CURRENT, history: {}, price_suggestion: SUGGESTION, future_key: { a: 1 } },
        8: { current: CURRENT, history: {}, price_suggestion: SUGGESTION },
      },
    });
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [ad] });

    await fetchAdStats(dir);

    const saved = read(dir);
    expect(saved.ads['7'].current.views).toBe(42);
    expect(saved.ads['7'].price_suggestion).toEqual(SUGGESTION);
    expect(saved.ads['7'].future_key).toEqual({ a: 1 });
    expect(saved.ads['8']).toBeUndefined();
    expect(saved.schema_version).toBe(1);
  });

  it('does not write a file of a newer format', async () => {
    const future = { schema_version: 5, last_updated: 'old', ads: { 7: { current: CURRENT, history: {} } } };
    write(dir, future);
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [ad] });

    await expect(fetchAdStats(dir)).resolves.toMatchObject({ status: 'ok' });
    expect(read(dir)).toEqual(future);
  });
});
