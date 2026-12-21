// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdStatsEntry, PriceSuggestion, StatsQuota } from '@/types/stats';
import { datasetRevision } from '../../dataset';
import { recordPriceSuggestion, recordQuota } from '../../history';
import type { JobRun } from '../../history-datasets';
import { REGISTRY } from '../../registry';
import type { Entry } from '../../types';
import { dailyTotals, dailySeries } from '../ad-stats';
import { ViewCache } from '../cache';
import { jobsView } from '../jobs';
import { seedAdStats, seedDataset } from '../../__tests__/seed';

const gateway = vi.hoisted(() => ({ kaSessionFetch: vi.fn(), gatewayFetch: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => gateway);
import { readQuota } from '../quota';
import { recordRepost, recordSync } from '../../ad-stats';
import { VIEWS, findView, readableRevisions, runView, type ViewDef } from '../registry';
import { series } from '../reputation';

const NOW = new Date('2026-12-16T10:00:00Z'); // 11:00 in Berlin, day 2026-12-16

describe('dailySeries', () => {
  const row = (date: string, views: number, replies = 0, watchlist = 0) => ({ date, views, replies, watchlist });

  it('puts the growth over missed days on the first day after the gap and leaves the missed days empty', () => {
    const s = dailySeries([row('2026-12-10', 1), row('2026-12-11', 2), row('2026-12-14', 9, 1), row('2026-12-16', 3)], 7, NOW);
    expect(s.start).toBe('2026-12-10');
    expect(s.views).toEqual([1, 2, 0, 0, 9, 0, 3]);
    expect(s.recorded).toEqual([true, true, false, false, true, false, true]);
    expect(s.mergedFrom).toEqual([null, null, null, null, '2026-12-12', null, '2026-12-15']);
    expect(s.totalViews).toBe(15);
    expect(s.totalReplies).toBe(1);
  });

  it('marks nothing without a gap, and not a day after a gap that brought no growth', () => {
    const s = dailySeries([row('2026-12-14', 4), row('2026-12-15', 5), row('2026-12-16', 0)], 3, NOW);
    expect(s.mergedFrom).toEqual([null, null, null]);
    const quiet = dailySeries([row('2026-12-10', 1), row('2026-12-16', 0)], 7, NOW);
    expect(quiet.mergedFrom.every(m => m === null)).toBe(true);
  });

  it('takes the previous recorded day from before the window', () => {
    const s = dailySeries([row('2026-12-05', 1), row('2026-12-15', 6)], 2, NOW);
    expect(s.mergedFrom).toEqual(['2026-12-06', null]);
  });

  it('is all empty without any day', () => {
    const s = dailySeries([], 3, NOW);
    expect(s.views).toEqual([0, 0, 0]);
    expect(s.recorded).toEqual([false, false, false]);
  });

  it('counts the day of `now` in the app time zone, not in UTC', () => {
    const lateEvening = new Date('2026-12-15T23:30:00Z'); // 00:30 on the 16th in Berlin
    expect(dailySeries([], 1, lateEvening).start).toBe('2026-12-16');
  });
});

describe('reputation series', () => {
  it('carries the latest value across a gap and says which days have a value of their own', () => {
    const s = series(
      [{ date: '2026-12-10', ratingCount: 5 }, { date: '2026-12-14', ratingCount: 8, followers: 2 }],
      7,
      NOW,
    );
    expect(s?.start).toBe('2026-12-10');
    expect(s?.ratingCount).toEqual([5, 5, 5, 5, 8, 8, 8]);
    // Days before a figure's first value stay empty.
    expect(s?.followers).toEqual([null, null, null, null, 2, 2, 2]);
    expect(s?.recorded).toEqual([true, false, false, false, true, false, false]);
    expect(s?.recordedDays).toBe(2);
  });

  it('is null without a stored day', () => {
    expect(series([], 30, NOW)).toBeNull();
  });

  it('ends on the Berlin day, whatever zone the process runs in', () => {
    const lateEvening = new Date('2026-12-15T23:30:00Z'); // 00:30 on the 16th in Berlin
    const s = series([{ date: '2026-12-16', ratingCount: 5 }], 3, lateEvening)!;
    expect(s.start).toBe('2026-12-14');
    expect(s.ratingCount).toEqual([null, null, 5]);
    expect(s.recorded).toEqual([false, false, true]);
  });
});

describe('jobsView', () => {
  const run = (at: string, command: string, result: string, durationMs: number): Entry<JobRun> => ({
    at,
    value: { id: `${at}-${command}`, command, result, durationMs, rejections: 0 },
  });

  it('averages per command, counts errors, ignores unfinished results and groups runs by app-time-zone day', () => {
    const view = jobsView(
      [
        run('2026-12-01T10:00:00Z', 'publish', 'completed', 9000), // outside the window
        run('2026-12-14T10:00:00Z', 'download', 'completed', 500),
        run('2026-12-15T23:30:00Z', 'publish', 'failed', 3000), // 00:30 on the 16th in Berlin
        run('2026-12-16T08:00:00Z', 'publish', 'completed', 1000),
        run('2026-12-16T09:00:00Z', 'publish', 'cancelled', 4000),
      ],
      7,
      NOW,
    );
    expect(view.start).toBe('2026-12-10');
    expect(view.perDay).toEqual([0, 0, 0, 0, 1, 0, 3]);
    expect(view.durations).toEqual([
      { command: 'publish', averageMs: 2000, longestMs: 3000, runs: 2, errors: 1, lastAt: '2026-12-16T08:00:00Z' },
      { command: 'download', averageMs: 500, longestMs: 500, runs: 1, errors: 0, lastAt: '2026-12-14T10:00:00Z' },
    ]);
  });

  it('is empty without runs', () => {
    expect(jobsView([], 3, NOW)).toEqual({ durations: [], perDay: [0, 0, 0], start: '2026-12-14' });
  });
});

describe('ViewCache', () => {
  it('drops the least recently used answer once the byte limit is passed', () => {
    const cache = new ViewCache(40); // 20 characters
    cache.set('a', 'aaaaaaaa');
    cache.set('b', 'bbbbbbbb');
    expect(cache.get('a')).toBe('aaaaaaaa'); // a is now the newest
    cache.set('c', 'cccccccc');
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('aaaaaaaa');
    expect(cache.get('c')).toBe('cccccccc');
  });

  it('keeps nothing that alone exceeds the limit, and replaces a key without double counting', () => {
    const cache = new ViewCache(20);
    cache.set('big', 'x'.repeat(50));
    expect(cache.get('big')).toBeUndefined();
    cache.set('k', 'aaaaaa');
    cache.set('k', 'bbbbbb');
    cache.set('j', 'cccc');
    expect(cache.get('k')).toBe('bbbbbb');
    expect(cache.get('j')).toBe('cccc');
  });
});

describe('view registry', () => {
  it('lists each view once, with a consumer, on a per-user dataset a signed-in user may read', () => {
    const keys = VIEWS.map(v => `${v.dataset}/${v.view}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const v of VIEWS) {
      expect(v.consumers.length, keys.join()).toBeGreaterThan(0);
      const entry = REGISTRY.find(e => e.name === v.dataset);
      expect(entry?.read).toBe('users');
      expect(entry?.scope).toBe('user');
    }
  });

  it('serves no view of a dataset only the server reads', () => {
    expect(findView('publish-log', 'history')).toBeUndefined();
    expect(findView('reputation', 'series')).toBeDefined();
    expect(findView('reputation', 'history')).toBeUndefined();
  });
});

describe('cache and revisions on disk', () => {
  let root: string;
  let anna: string;
  let ben: string;
  const quota = (newAds: number): StatsQuota => ({ fetched_at: '2026-12-16T09:00:00.000Z', buckets: [{ bucket: 'CONSUMER_GOODS', newAds, liveAds: null }] });

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'views-'));
    vi.stubEnv('BOT_DIR', root);
    anna = path.join(root, 'users', 'anna');
    ben = path.join(root, 'users', 'ben');
    fs.mkdirSync(anna, { recursive: true });
    fs.mkdirSync(ben, { recursive: true });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('answers from the cache until the dataset is written, then recomputes', async () => {
    await recordQuota(anna, quota(1), NOW);
    const run = vi.fn((ws: string) => readQuota(ws));
    const def: ViewDef = { ...findView('quota', 'current')!, run };

    const first = await runView(def, anna, undefined, NOW);
    expect(await runView(def, anna, undefined, NOW)).toBe(first);
    expect(run).toHaveBeenCalledTimes(1);

    await recordQuota(anna, quota(2), NOW);
    const second = await runView(def, anna, undefined, NOW);
    expect(run).toHaveBeenCalledTimes(2);
    expect(JSON.parse(second).buckets[0].newAds).toBe(2);
  });

  it('recomputes when the day changes, because every window moves with it', async () => {
    await recordQuota(anna, quota(1), NOW);
    const run = vi.fn((ws: string) => readQuota(ws));
    const def: ViewDef = { ...findView('quota', 'current')!, run };
    await runView(def, anna, undefined, NOW);
    await runView(def, anna, undefined, new Date('2026-12-17T10:00:00Z'));
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('keeps the answers of two workspaces apart', async () => {
    await recordQuota(anna, quota(1), NOW);
    await recordQuota(ben, quota(7), NOW);
    const def = findView('quota', 'current')!;
    expect(JSON.parse(await runView(def, anna, undefined, NOW)).buckets[0].newAds).toBe(1);
    expect(JSON.parse(await runView(def, ben, undefined, NOW)).buckets[0].newAds).toBe(7);
  });

  it('changes the revision of a dataset with every write and nothing else', async () => {
    expect(datasetRevision('quota', anna)).toBe('0');
    await recordQuota(anna, quota(1), NOW);
    const first = datasetRevision('quota', anna);
    expect(first).not.toBe('0');
    expect(datasetRevision('quota', anna)).toBe(first);
    await recordQuota(anna, quota(2), NOW);
    expect(datasetRevision('quota', anna)).not.toBe(first);
    expect(datasetRevision('quota', ben)).toBe('0');
  });

  it('reports revisions only for datasets a user may read', async () => {
    await recordQuota(anna, quota(1), NOW);
    const revisions = readableRevisions(anna);
    expect(revisions.quota).toBe(datasetRevision('quota', anna));
    expect(revisions.reputation).toBe('0');
    expect(revisions).not.toHaveProperty('publish-log');
    expect(revisions).not.toHaveProperty('push-vapid');
    expect(revisions).not.toHaveProperty('push-subscriptions');
  });
});

describe('ad-stats views', () => {
  let ws: string;
  const entry = (views: number, state = 'active') => ({ views, watchlist: 1, replies: 0, state, expires_at: null, activated_at: '01.12.2026' });
  const suggestion = (recommended: number): PriceSuggestion => ({ recommended, min: 80, max: 130, offers: 5, for_input: 'k', fetched_at: '2026-12-15T08:00:00.000Z' });
  const seed = (price?: PriceSuggestion) => seedAdStats(ws, {
    last_updated: '2026-12-15T08:00:00.000Z',
    ads: {
      7: { current: entry(20), history: { '2026-12-14': entry(15), '2026-12-15': entry(20) }, ...(price ? { price_suggestion: price } : {}) },
    },
  });

  beforeEach(() => {
    ws = fs.mkdtempSync(path.join(os.tmpdir(), 'views-stats-'));
    vi.stubEnv('BOT_DIR', ws);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(ws, { recursive: true, force: true });
  });

  it('current answers the current values of every ad, with the views gained and the stored recommendation', async () => {
    seed(suggestion(100));
    const out = JSON.parse(await runView(findView('ad-stats', 'current')!, ws, undefined, NOW));
    expect(out.last_updated).toBe('2026-12-15T08:00:00.000Z');
    expect(out.ads['7']).toMatchObject({ views: 20, state: 'active', views_delta_1d: 5, price_suggestion: { recommended: 100 } });
    expect(out.ads['7']).not.toHaveProperty('history');
  });

  it('current is empty before the first sync', async () => {
    expect(JSON.parse(await runView(findView('ad-stats', 'current')!, ws, undefined, NOW))).toEqual({ last_updated: null, ads: {} });
  });

  it('current follows a new recommendation although the stats themselves did not change', async () => {
    seed(suggestion(100));
    const def = findView('ad-stats', 'current')!;
    expect(JSON.parse(await runView(def, ws, undefined, NOW)).ads['7'].price_suggestion.recommended).toBe(100);
    await recordPriceSuggestion(ws, 7, suggestion(120));
    expect(JSON.parse(await runView(def, ws, undefined, NOW)).ads['7'].price_suggestion.recommended).toBe(120);
  });

  it('totals answers the per-day gains of all ads, the first recorded day having no baseline', async () => {
    seed();
    const out = JSON.parse(await runView(findView('ad-stats', 'totals')!, ws, undefined, NOW));
    expect(out).toEqual(dailyTotals(ws));
    expect(out).toEqual([{ date: '2026-12-15', views: 5, watchlist: 1, replies: 0 }]);
  });

  it.each([
    ['single user', () => ws],
    ['multi user', () => path.join(ws, 'users', 'anna')],
  ])('chains answers deleted ads and reposted chains, and follows a repost although current.json did not change (%s)', async (_mode, workspace) => {
    const target = workspace();
    fs.mkdirSync(target, { recursive: true });
    const sync = (day: string, ads: Record<number, AdStatsEntry>) =>
      recordSync(target, Object.entries(ads).map(([id, e]) => ({ id: Number(id), entry: e })), new Date(`${day}T10:00:00.000Z`));
    await sync('2026-12-01', { 1: { ...entry(10), title: 'Rad', url: null }, 2: { ...entry(3), title: 'Tisch', url: null } });
    await sync('2026-12-02', { 1: { ...entry(12), title: 'Rad', url: null } });
    const def = findView('ad-stats', 'chains')!;
    expect(JSON.parse(await runView(def, target, undefined, NOW))).toEqual([
      {
        id: '2', ids: ['2'], title: 'Tisch', deleted: true, reposts: 0, views: 3, watchlist: 1, replies: 0,
        rounds: [{ index: 1, from: '2026-12-01', to: '2026-12-01', online: false, views: 3, watchlist: 1, replies: 0 }],
      },
    ]);
    await recordRepost(target, 1, 3, new Date('2026-12-03T10:00:00.000Z'));
    const rows = JSON.parse(await runView(def, target, undefined, NOW));
    const chain = rows.find((r: { ids: string[] }) => r.ids.includes('3'));
    expect(chain).toMatchObject({ ids: ['1', '3'], reposts: 1 });
    // the round table follows the repost although current.json did not change: id 1 still counts as online there, id 3 was never synced
    expect(chain.rounds.map((r: { index: number; online: boolean }) => [r.index, r.online])).toEqual([[1, true], [2, false]]);
  });

  it('daily answers the window of 30 days that ends today', async () => {
    seed();
    const out = JSON.parse(await runView(findView('ad-stats', 'daily')!, ws, undefined, NOW));
    expect(out.views).toHaveLength(30);
    expect(out.start).toBe('2026-11-17');
  });
});
