import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { fetchKaAds } = vi.hoisted(() => ({ fetchKaAds: vi.fn() }));
vi.mock('@/lib/ka/management-api', async (importOriginal) => ({ ...(await importOriginal<object>()), fetchKaAds }));

import { seedAdStats } from '@/lib/store/__tests__/seed';
import { updateStatsCurrent } from '@/lib/store/ad-stats';
import { fetchAdStats, loadStats } from '../stats-fetcher';

const SUGGESTION = { recommended: 120, min: 90, max: 150, offers: 14, for_input: 'abc', fetched_at: '2026-12-10T10:00:00.000Z' };
const CURRENT = { views: 5, watchlist: 1, replies: 0, state: 'active', activated_at: null, expires_at: null };

let dir: string;
const currentFile = (ws: string) => path.join(ws, '.data', 'ad-stats', 'current.json');
const readCurrent = (ws: string) => JSON.parse(fs.readFileSync(currentFile(ws), 'utf-8')).value;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stats-store-'));
  fetchKaAds.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('loadStats', () => {
  it('is empty for a workspace without stats', () => {
    expect(loadStats(dir)).toEqual({ last_updated: '', ads: {} });
  });

  it('reads the history of an ad from the month files, date-keyed', () => {
    seedAdStats(dir, { last_updated: '2026-01-01T00:00:00Z', ads: { 1: { current: CURRENT, history: { '2025-12-31': { views: 3 } } } } });
    expect(loadStats(dir).ads['1'].history).toEqual({
      '2025-12-31': { views: 3, watchlist: 0, replies: 0, state: 'unknown', expires_at: null },
      // the day of the last sync comes from the current state
      '2026-01-01': { views: 5, watchlist: 1, replies: 0, state: 'active', expires_at: null },
    });
    expect(loadStats(dir).ads['1'].current.views).toBe(5);
    expect(loadStats(dir).schema_version).toBe(1);
  });

  it('leaves ads out that a sync no longer lists', () => {
    seedAdStats(dir, { last_updated: '2026-01-01T00:00:00Z', ads: { 1: { current: CURRENT, history: {} } } });
    return updateStatsCurrent(dir, (doc) => { doc.ads['1'].deleted_at = '2026-01-02T00:00:00.000Z'; }).then(() => {
      expect(Object.keys(loadStats(dir).ads)).toEqual([]);
    });
  });
});

describe('updateStatsCurrent', () => {
  it('runs concurrent changes one after another on the latest state', async () => {
    seedAdStats(dir, { last_updated: 'x', ads: { 1: { current: { ...CURRENT, views: 0 }, history: {} } } });
    await Promise.all([1, 2, 3].map(() => updateStatsCurrent(dir, (doc) => { doc.ads['1'].current.views += 1; })));
    expect(readCurrent(dir).ads['1'].current.views).toBe(3);
  });

  it('skips the write when the change returns false', async () => {
    seedAdStats(dir, { last_updated: 'before', ads: {} });
    expect(await updateStatsCurrent(dir, (doc) => { doc.last_updated = 'after'; return false; })).toBe(false);
    expect(readCurrent(dir).last_updated).toBe('before');
  });

  it('creates the state for a workspace without one', async () => {
    expect(await updateStatsCurrent(dir, (doc) => { doc.last_updated = 'now'; })).toBe(true);
    expect(readCurrent(dir)).toMatchObject({ last_updated: 'now', ads: {} });
  });

  it('keeps single-user (workspace = BOT_DIR) and multi-user workspaces apart', async () => {
    const botDir = dir;
    const userDir = path.join(dir, 'users', 'alice');
    fs.mkdirSync(userDir, { recursive: true });
    vi.stubEnv('BOT_DIR', botDir);
    await Promise.all([
      updateStatsCurrent(botDir, (doc) => { doc.last_updated = 'single'; }),
      updateStatsCurrent(userDir, (doc) => { doc.last_updated = 'multi'; }),
    ]);
    vi.unstubAllEnvs();
    expect(readCurrent(botDir).last_updated).toBe('single');
    expect(readCurrent(userDir).last_updated).toBe('multi');
  });

  it('reads a newer format but never writes it', async () => {
    const file = currentFile(dir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const future = { name: 'ad-stats', version: 2, value: { last_updated: 'x', day: '', ads: { 3: { current: CURRENT } }, surprise: true } };
    fs.writeFileSync(file, JSON.stringify(future));

    expect(loadStats(dir).ads['3'].current.views).toBe(5);
    expect(await updateStatsCurrent(dir, (doc) => { doc.ads['3'].current.views = 99; })).toBe(false);
    expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual(future);
    expect(vi.mocked(console.warn).mock.calls.some(([line]) => String(line).includes('newer version'))).toBe(true);
  });
});

describe('fetchAdStats keeps sections it does not own', () => {
  const ad = { id: 7, title: 'Rad', price: '', category: '', imageCount: 0, viewCount: 42, watchCount: 2, replies: 1, state: 'active' };

  it('rebuilds current but keeps the price recommendation (own dataset) and unknown keys; an ad that is no longer listed is marked deleted', async () => {
    seedAdStats(dir, {
      last_updated: 'old',
      ads: {
        7: { current: CURRENT, history: {}, price_suggestion: SUGGESTION, future_key: { a: 1 } },
        8: { current: CURRENT, history: {}, price_suggestion: SUGGESTION },
      },
    });
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [ad] });

    await fetchAdStats(dir);

    const saved = readCurrent(dir);
    expect(saved.ads['7'].current.views).toBe(42);
    expect(loadStats(dir).ads['7'].price_suggestion).toEqual(SUGGESTION);
    expect(saved.ads['7'].future_key).toEqual({ a: 1 });
    expect(saved.ads['7'].last_title).toBe('Rad');
    expect(saved.ads['8'].deleted_at).toEqual(expect.any(String));
    expect(Object.keys(loadStats(dir).ads)).toEqual(['7']);
  });

  it('does not write a state of a newer format', async () => {
    const file = currentFile(dir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const future = { name: 'ad-stats', version: 5, value: { last_updated: 'old', day: '', ads: { 7: { current: CURRENT } } } };
    fs.writeFileSync(file, JSON.stringify(future));
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [ad] });

    await expect(fetchAdStats(dir)).resolves.toMatchObject({ status: 'ok' });
    expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual(future);
  });
});
