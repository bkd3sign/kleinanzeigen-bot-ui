// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdStatsEntry } from '@/types/stats';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { adStatsCodec, type DayEntry } from '../ad-stats-dataset';
import { closeStatsDay, markStatsDeleted, recordRepost, recordSync, updateStatsCurrent } from '../ad-stats';
import { dataset } from '../dataset';
import { recordPriceSuggestion, recordQuota } from '../history';
import { setSetting } from '../settings';
import { adChains, adHistory, chainHistory, chainRows, dailyTotals, loadEvents, loadRounds, recentHistory, statsDays } from '../views/ad-stats';
import { referenceDailyTotals } from './ad-stats-reference';
import { seedAdStats } from './seed';

const entry = (views: number, o: Partial<AdStatsEntry> = {}): AdStatsEntry => ({
  views,
  watchlist: 0,
  replies: 0,
  state: 'active',
  activated_at: null,
  expires_at: '1.1.2027',
  title: 'Fahrrad',
  url: null,
  ...o,
});

let root: string;
let ws: string;
const sync = (iso: string, ads: Record<number, AdStatsEntry>) =>
  recordSync(ws, Object.entries(ads).map(([id, e]) => ({ id: Number(id), entry: e })), new Date(iso));
const statsDir = () => path.join(ws, '.data', 'ad-stats');
const currentDoc = () => dataset<{ day: string; at?: number; ads: Record<string, { current: AdStatsEntry; deleted_at?: string; last_title?: string }> }>('ad-stats', ws).read()!;
const monthDays = (month: string) => dataset('ad-stats', ws).entriesOf(month).map((e) => e.at);
const day0 = '2026-12-16T10:00:00.000Z';
const dayList = () => statsDays(ws).map((e) => e.at);

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-stats-'));
  vi.stubEnv('BOT_DIR', root);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe.each([
  ['single user (workspace = BOT_DIR)', (r: string) => r],
  ['multi user (workspace = BOT_DIR/users/anna)', (r: string) => path.join(r, 'users', 'anna')],
])('ad history, %s', (_layout, workspaceOf) => {
  beforeEach(() => {
    ws = workspaceOf(root);
    fs.mkdirSync(ws, { recursive: true });
  });

  describe('day keys in Europe/Berlin', () => {
    it('00:30 winter: a sync late on the UTC day before belongs to the Berlin day after', async () => {
      await sync('2026-12-15T23:30:00.000Z', { 1: entry(5) });
      expect(currentDoc()).toMatchObject({ day: '2026-12-16', at: 30 });
    });

    it('00:30 summer: two hours ahead of UTC', async () => {
      await sync('2026-06-15T22:30:00.000Z', { 1: entry(5) });
      expect(currentDoc()).toMatchObject({ day: '2026-06-16', at: 30 });
    });

    it('the day changes with the clock change at the end of October as well', async () => {
      await sync('2026-10-24T22:30:00.000Z', { 1: entry(1) }); // 00:30 CEST on the 25th
      expect(currentDoc().day).toBe('2026-10-25');
      await sync('2026-10-25T23:30:00.000Z', { 1: entry(2) }); // 00:30 CET on the 26th
      expect(currentDoc().day).toBe('2026-10-26');
      expect(dayList()).toEqual(['2026-10-25', '2026-10-26']);
    });
  });

  describe('write load and the day', () => {
    it('a sync writes only current.json; the last sync of the day wins', async () => {
      await sync('2026-12-16T08:00:00.000Z', { 1: entry(5) });
      await sync('2026-12-16T14:00:00.000Z', { 1: entry(9) });
      expect(fs.readdirSync(statsDir()).filter((f) => f.endsWith('.json'))).toEqual(['current.json']);
      expect(currentDoc().ads['1'].current.views).toBe(9);
      expect(adHistory(ws).get('1')).toEqual({ '2026-12-16': expect.objectContaining({ views: 9 }) });
    });

    it('the finished day goes into the month file once, at the first sync of the next day, with its last values', async () => {
      await sync('2026-12-16T08:00:00.000Z', { 1: entry(5) });
      await sync('2026-12-16T20:00:00.000Z', { 1: entry(7) });
      await sync('2026-12-17T08:00:00.000Z', { 1: entry(9) });
      expect(monthDays('2026-12')).toEqual(['2026-12-16']);
      const [day] = dataset<unknown, DayEntry>('ad-stats', ws).entriesOf('2026-12');
      expect(day.value['1']).toEqual({ views: 7, watchlist: 0, replies: 0, state: 'active', expires_at: '1.1.2027', at: 21 * 60 });
      await sync('2026-12-17T12:00:00.000Z', { 1: entry(10) });
      expect(monthDays('2026-12')).toEqual(['2026-12-16']);
      expect(dayList()).toEqual(['2026-12-16', '2026-12-17']);
    });

    it('crash mid-day keeps the day: what the last sync stored is read back, and the next day flushes it', async () => {
      await sync('2026-12-16T08:00:00.000Z', { 1: entry(5) });
      // nothing else happens (the process dies); a fresh read finds the day
      expect(dayList()).toEqual(['2026-12-16']);
      expect(loadStats(ws).ads['1'].history).toEqual({ '2026-12-16': expect.objectContaining({ views: 5 }) });
      await sync('2026-12-17T08:00:00.000Z', { 1: entry(6) });
      expect(monthDays('2026-12')).toEqual(['2026-12-16']);
    });

    it('app off for 3 days leaves a gap: only seen values are stored and the gain lands on the first day after', async () => {
      await sync('2026-12-10T10:00:00.000Z', { 1: entry(10) });
      await sync('2026-12-14T10:00:00.000Z', { 1: entry(18) });
      expect(dayList()).toEqual(['2026-12-10', '2026-12-14']);
      expect(dailyTotals(ws)).toEqual([{ date: '2026-12-14', views: 8, watchlist: 0, replies: 0 }]);
    });

    it('update day: a migrated state keeps its UTC day, the next sync neither repeats nor skips a day', async () => {
      // the previous release stored the UTC date of 23:30 UTC; Berlin is already on the 16th
      seedAdStats(ws, { last_updated: '2026-12-15T23:30:00.000Z', ads: { 1: { current: entry(5), history: { '2026-12-14': entry(3), '2026-12-15': entry(5) } } } });
      await sync('2026-12-16T08:00:00.000Z', { 1: entry(6) });
      await sync('2026-12-16T23:30:00.000Z', { 1: entry(7) }); // 00:30 on the 17th in Berlin
      await sync('2026-12-17T10:00:00.000Z', { 1: entry(8) });
      expect(dayList()).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17']);
      expect(monthDays('2026-12')).toEqual(['2026-12-14', '2026-12-15', '2026-12-16']);
    });

    it('closes the day without a following sync, once, and never today', async () => {
      await sync('2026-12-16T08:00:00.000Z', { 1: entry(5) });
      expect(await closeStatsDay(ws, new Date('2026-12-16T22:00:00.000Z'))).toEqual({ flushed: false, summarized: 0 });
      expect(await closeStatsDay(ws, new Date('2026-12-16T23:30:00.000Z'))).toEqual({ flushed: true, summarized: 0 });
      expect(monthDays('2026-12')).toEqual(['2026-12-16']);
      const written = fs.statSync(path.join(statsDir(), '2026-12.json')).mtimeMs;
      expect(await closeStatsDay(ws, new Date('2026-12-18T10:00:00.000Z'))).toEqual({ flushed: false, summarized: 0 });
      expect(fs.statSync(path.join(statsDir(), '2026-12.json')).mtimeMs).toBe(written);
      await sync('2026-12-17T08:00:00.000Z', { 1: entry(6) });
      expect(dayList()).toEqual(['2026-12-16', '2026-12-17']);
    });

    it('month change: the month that is over gets its summary and totals stay the same', async () => {
      await sync('2027-01-30T10:00:00.000Z', { 1: entry(10), 2: entry(0) });
      await sync('2027-01-31T10:00:00.000Z', { 1: entry(14), 2: entry(3) });
      const before = dailyTotals(ws);
      await sync('2027-02-01T10:00:00.000Z', { 1: entry(20), 2: entry(3) });
      expect(monthDays('2027-01')).toEqual(['2027-01-30', '2027-01-31']);
      expect(fs.existsSync(path.join(statsDir(), '2027-01.summary.json'))).toBe(true);
      expect(dailyTotals(ws)).toEqual([...before, { date: '2027-02-01', views: 6, watchlist: 0, replies: 0 }]);
    });

    it('closing summarizes every closed month that has none yet', async () => {
      seedAdStats(ws, { last_updated: '2026-12-02T10:00:00.000Z', ads: { 1: { current: entry(9), history: { '2026-10-01': entry(1), '2026-11-01': entry(5), '2026-12-02': entry(9) } } } });
      // the migrated last day is already in its month file: nothing to flush, the closed months still get their summary
      expect(await closeStatsDay(ws, new Date('2026-12-03T10:00:00.000Z'))).toEqual({ flushed: false, summarized: 2 });
      expect(fs.existsSync(path.join(statsDir(), '2026-10.summary.json'))).toBe(true);
      expect(fs.existsSync(path.join(statsDir(), '2026-11.summary.json'))).toBe(true);
      expect(fs.existsSync(path.join(statsDir(), '2026-12.summary.json'))).toBe(false);
    });
  });

  describe('per-day totals', () => {
    const file = (histories: Record<string, Record<string, { views: number; watchlist?: number; replies?: number }>>) =>
      seedAdStats(ws, { last_updated: '', ads: Object.fromEntries(Object.entries(histories).map(([id, history]) => [id, { current: entry(0), history }])) });
    const h = (views: number, watchlist = 0, replies = 0) => ({ views, watchlist, replies });

    it('is empty without ads or with a single recorded day per ad', () => {
      file({});
      expect(dailyTotals(ws)).toEqual([]);
      file({ 1: { '2026-12-01': h(5) } });
      expect(dailyTotals(ws)).toEqual([]);
    });

    it('turns cumulative views and replies into per-day gains summed over ads', () => {
      file({
        1: { '2026-12-01': h(10, 1, 0), '2026-12-02': h(14, 2, 1), '2026-12-03': h(20, 2, 1) },
        2: { '2026-12-01': h(0, 0, 0), '2026-12-02': h(3, 1, 0), '2026-12-03': h(4, 1, 2) },
      });
      expect(dailyTotals(ws)).toEqual([
        { date: '2026-12-02', views: 7, watchlist: 3, replies: 1 },
        { date: '2026-12-03', views: 7, watchlist: 3, replies: 2 },
      ]);
    });

    it('counts a counter that dropped as 0 and attributes a gap to the later day', () => {
      file({ 1: { '2026-12-01': h(50), '2026-12-02': h(2), '2026-12-05': h(9) } });
      expect(dailyTotals(ws).map((d) => [d.date, d.views])).toEqual([['2026-12-02', 0], ['2026-12-05', 7]]);
    });

    it('keeps a day recorded only for a newly seen ad out of the result', () => {
      file({ 1: { '2026-12-03': h(5) }, 2: { '2026-12-02': h(1), '2026-12-03': h(4) } });
      expect(dailyTotals(ws)).toEqual([{ date: '2026-12-03', views: 3, watchlist: 0, replies: 0 }]);
    });

    it('ignores an ad whose history is not an object', () => {
      seedAdStats(ws, { last_updated: '', ads: { 9: { current: entry(0), history: [] } } });
      expect(dailyTotals(ws)).toEqual([]);
    });

    it('reads a closed month from its summary and gets the figures of the days: ads that come, go and skip days', async () => {
      const histories: Record<string, Record<string, { views: number; watchlist: number; replies: number }>> = {
        1: { '2026-10-30': h(5, 1), '2026-10-31': h(9, 1, 1), '2026-11-02': h(12, 2, 1), '2026-12-01': h(20, 2, 3), '2026-12-02': h(21, 2, 3) },
        2: { '2026-11-03': h(0, 0), '2026-11-04': h(4, 1), '2026-12-02': h(6, 1, 1) },
        3: { '2026-10-31': h(100, 5), '2026-12-01': h(40, 5, 2) },
      };
      file(histories);
      const direct = dailyTotals(ws);
      expect(direct).toEqual(referenceDailyTotals(histories));
      await dataset('ad-stats', ws).summarize('2026-10');
      await dataset('ad-stats', ws).summarize('2026-11');
      expect(dailyTotals(ws)).toEqual(direct);
    });

    it('a summary that is not usable is ignored, the month is read day by day', async () => {
      file({ 1: { '2026-11-01': h(1), '2026-11-02': h(4), '2026-12-01': h(6) } });
      const summary = path.join(statsDir(), '2026-11.summary.json');
      fs.writeFileSync(summary, JSON.stringify({ name: 'ad-stats', version: 1, month: '2026-11', summary: { nonsense: true } }));
      expect(dailyTotals(ws).map((d) => [d.date, d.views])).toEqual([['2026-11-02', 3], ['2026-12-01', 2]]);
    });
  });

  describe('deleted ads', () => {
    it('an ad the sync no longer lists keeps its daily values and last title, and drops out of the online state', async () => {
      await sync('2026-12-16T08:00:00.000Z', { 1: entry(5, { title: 'Rad' }), 2: entry(3, { title: 'Tisch' }) });
      await sync('2026-12-17T08:00:00.000Z', { 1: entry(6, { title: 'Rad' }) });
      expect(Object.keys(loadStats(ws).ads)).toEqual(['1']);
      expect(currentDoc().ads['2']).toMatchObject({ last_title: 'Tisch', deleted_at: expect.any(String) });
      expect(adHistory(ws).get('2')).toEqual({ '2026-12-16': expect.objectContaining({ views: 3 }) });
      // the old values are not carried into later days
      await sync('2026-12-18T08:00:00.000Z', { 1: entry(7, { title: 'Rad' }) });
      expect(Object.keys(adHistory(ws).get('2')!)).toEqual(['2026-12-16']);
      expect(loadRounds(ws)).toEqual([{ id: 2, chain: 2, start: '2026-12-16', end: '2026-12-16', views: 3, watchlist: 0, replies: 0 }]);
    });

    it('an ad that is gone for a day and seen on the same day before keeps that day', async () => {
      await sync('2026-12-16T08:00:00.000Z', { 1: entry(5), 2: entry(3) });
      await sync('2026-12-16T12:00:00.000Z', { 1: entry(6) });
      await sync('2026-12-17T08:00:00.000Z', { 1: entry(7) });
      expect(adHistory(ws).get('2')).toEqual({ '2026-12-16': expect.objectContaining({ views: 3 }) });
    });

    it('a delete run marks the ads, keeps their history and last title and writes the closing round', async () => {
      await sync('2026-12-16T08:00:00.000Z', { 1: entry(5, { title: 'Rad' }), 2: entry(3, { title: 'Tisch' }) });
      await sync('2026-12-17T08:00:00.000Z', { 1: entry(6, { title: 'Rad' }), 2: entry(4, { title: 'Tisch' }) });
      await markStatsDeleted(ws, [2, 99]);
      expect(Object.keys(loadStats(ws).ads)).toEqual(['1']);
      expect(currentDoc().ads['2']).toMatchObject({ last_title: 'Tisch', deleted_at: expect.any(String) });
      expect(adHistory(ws).get('2')).toHaveProperty(['2026-12-16']);
      expect(loadRounds(ws)).toEqual([{ id: 2, chain: 2, start: '2026-12-16', end: '2026-12-17', views: 4, watchlist: 0, replies: 0 }]);
      // an empty list from Kleinanzeigen keeps the state as it is; ad 2 stays marked, ad 1 stays online
      await markStatsDeleted(ws, [2]);
      expect(loadRounds(ws)).toHaveLength(1);
    });

    it('the same id back reconnects its history and takes the closing round away', async () => {
      await sync('2026-12-16T08:00:00.000Z', { 2: entry(3) });
      await markStatsDeleted(ws, [2]);
      expect(loadRounds(ws)).toHaveLength(1);
      await sync('2026-12-17T08:00:00.000Z', { 2: entry(4) });
      expect(Object.keys(loadStats(ws).ads)).toEqual(['2']);
      expect(currentDoc().ads['2'].deleted_at).toBeUndefined();
      expect(loadRounds(ws)).toEqual([]);
      expect(Object.keys(adHistory(ws).get('2')!)).toEqual(['2026-12-16', '2026-12-17']);
    });

    it('YAML deleted while online keeps syncing: the history does not depend on the ad file', async () => {
      const yamlFile = path.join(ws, 'ads', 'ad_x', 'ad_x.yaml');
      fs.mkdirSync(path.dirname(yamlFile), { recursive: true });
      fs.writeFileSync(yamlFile, 'id: 1\ntitle: Rad\n');
      await sync('2026-12-16T08:00:00.000Z', { 1: entry(5) });
      fs.rmSync(path.dirname(yamlFile), { recursive: true });
      await sync('2026-12-17T08:00:00.000Z', { 1: entry(8) });
      await sync('2026-12-18T08:00:00.000Z', { 1: entry(9) });
      expect(Object.keys(adHistory(ws).get('1')!)).toEqual(['2026-12-16', '2026-12-17', '2026-12-18']);
      expect(currentDoc().ads['1'].deleted_at).toBeUndefined();
    });

    it('keeps the last title when a later sync lists the ad with an empty title', async () => {
      await sync('2026-12-16T08:00:00.000Z', { 1: entry(5, { title: 'Rad' }) });
      await sync('2026-12-17T08:00:00.000Z', { 1: entry(6, { title: '' }) });
      expect(currentDoc().ads['1'].last_title).toBe('Rad');
    });
  });

  describe('reposts and chains', () => {
    const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T10:00:00.000Z`;

    it('a repost writes the event and the closing round of the old id; the same pair is written once', async () => {
      await sync(day(10), { 1: entry(50, { watchlist: 2, replies: 1 }) });
      await sync(day(11), { 1: entry(60, { watchlist: 3, replies: 2 }) });
      expect(await recordRepost(ws, 1, 2, new Date(day(12)))).toBe(true);
      expect(await recordRepost(ws, 1, 2, new Date(day(13)))).toBe(false);
      expect(await recordRepost(ws, 5, 5, new Date(day(13)))).toBe(false);
      expect(loadEvents(ws)).toEqual([{ at: day(12), from: 1, to: 2, round: 1 }]);
      expect(loadRounds(ws)).toEqual([{ id: 1, chain: 1, start: '2026-12-10', end: '2026-12-11', views: 60, watchlist: 3, replies: 2 }]);
    });

    it('chain over three ids sums the totals of every id, each counting from 0', async () => {
      await sync(day(1), { 1: entry(40, { replies: 2, watchlist: 1 }) });
      await sync(day(2), { 1: entry(50, { replies: 3, watchlist: 2 }) });
      await recordRepost(ws, 1, 2, new Date(day(3)));
      await sync(day(3), { 2: entry(0) });
      await sync(day(4), { 2: entry(30, { replies: 1 }) });
      await recordRepost(ws, 2, 3, new Date(day(5)));
      await sync(day(5), { 3: entry(0) });
      await sync(day(6), { 3: entry(12, { replies: 4, watchlist: 1 }) });

      expect(loadEvents(ws).map((e) => [e.from, e.to, e.round])).toEqual([[1, 2, 1], [2, 3, 2]]);
      const chain = adChains(ws).find((c) => c.ids.includes(3))!;
      expect(chain).toMatchObject({ chain: 1, ids: [1, 2, 3], reposts: 2, title: 'Fahrrad' });
      expect(chain.segments.map((s) => [s.id, s.round, s.views, s.replies, s.start, s.end])).toEqual([
        [1, 0, 50, 3, '2026-12-01', '2026-12-02'],
        [2, 1, 30, 1, '2026-12-03', '2026-12-04'],
        [3, 2, 12, 4, '2026-12-05', '2026-12-06'],
      ]);
      expect(chain.totals).toEqual({ views: 92, watchlist: 3, replies: 8 });
      expect(adChains(ws)).toHaveLength(1);
    });

    it('the daily totals across a repost count the new id from 0 and never a negative gain', async () => {
      await sync(day(1), { 1: entry(40) });
      await sync(day(2), { 1: entry(50) });
      await recordRepost(ws, 1, 2, new Date(day(3)));
      await sync(day(3), { 2: entry(0) });
      await sync(day(4), { 2: entry(7) });
      expect(dailyTotals(ws).map((d) => [d.date, d.views])).toEqual([['2026-12-02', 10], ['2026-12-04', 7]]);
    });

    it('kept old ad online in parallel: both series stay and the chain counts both', async () => {
      await sync(day(1), { 1: entry(40) });
      await sync(day(2), { 1: entry(50) });
      await recordRepost(ws, 1, 2, new Date(day(3)));
      await sync(day(3), { 1: entry(55), 2: entry(0) });
      await sync(day(4), { 1: entry(58), 2: entry(9) });
      expect(Object.keys(adHistory(ws).get('1')!)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
      const [chain] = adChains(ws);
      expect(chain.ids).toEqual([1, 2]);
      // the old id shows what it collected since the repost as well, not only the figures of the closing round
      expect(chain.segments.map((s) => [s.id, s.views])).toEqual([[1, 58], [2, 9]]);
      expect(chain.totals.views).toBe(67);
      expect(Object.keys(loadStats(ws).ads).sort()).toEqual(['1', '2']);
    });

    it('missing mapping keeps two series, never guessed from the title', async () => {
      await sync(day(1), { 1: entry(40, { title: 'Gleich' }) });
      await sync(day(2), { 1: entry(50, { title: 'Gleich' }) });
      await sync(day(3), { 2: entry(5, { title: 'Gleich' }) });
      const chains = adChains(ws);
      expect(chains.map((c) => c.ids)).toEqual([[1], [2]]);
      expect(chains.every((c) => c.reposts === 0)).toBe(true);
    });

    it('a chain survives the expiry of the old daily values: the round keeps its figures', async () => {
      await sync(day(1), { 1: entry(40, { replies: 2 }) });
      await recordRepost(ws, 1, 2, new Date(day(2)));
      await sync(day(2), { 2: entry(3) });
      // retention removed the month of the old id's values
      fs.rmSync(path.join(statsDir(), '2026-12.json'), { force: true });
      fs.rmSync(path.join(statsDir(), 'current.json'), { force: true });
      await sync('2027-01-05T10:00:00.000Z', { 2: entry(8) });
      const chain = adChains(ws).find((c) => c.ids.includes(1))!;
      expect(chain.segments.find((s) => s.id === 1)).toMatchObject({ views: 40, replies: 2, start: '2026-12-01', end: '2026-12-01' });
      expect(chain.totals.views).toBe(48);
    });

    it('on a shared day the newest round wins, whatever order the ids were listed in', async () => {
      await sync(day(1), { 1: entry(40) });
      // two reposts of the same ad (the old one kept online): ids 3 then 2, so id order and event order differ
      await recordRepost(ws, 1, 3, new Date(day(2)));
      await recordRepost(ws, 1, 2, new Date(day(3)));
      await sync(day(4), { 2: entry(7), 3: entry(9) });
      expect(chainHistory(ws, '2').history['2026-12-04'].views).toBe(9);
    });
  });

  describe('chain rows of the stats table', () => {
    const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}T10:00:00.000Z`;

    it('lists a reposted online ad with the chain totals and a gone ad with its last title; plain online ads have no row', async () => {
      await sync(day(1), { 1: entry(40, { title: 'Rad' }), 5: entry(7, { title: 'Tisch' }), 9: entry(2, { title: 'Lampe' }) });
      await sync(day(2), { 1: entry(50, { title: 'Rad' }), 5: entry(8, { title: 'Tisch' }), 9: entry(3, { title: 'Lampe' }) });
      await recordRepost(ws, 1, 2, new Date(day(3)));
      await sync(day(3), { 2: entry(0, { title: 'Rad neu' }), 5: entry(9, { title: 'Tisch' }) }); // 9 is gone
      await sync(day(4), { 2: entry(6, { title: 'Rad neu' }), 5: entry(10, { title: 'Tisch' }) });
      expect(chainRows(ws).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
        {
          id: '2', ids: ['1', '2'], title: 'Rad neu', deleted: false, reposts: 1, views: 56, watchlist: 0, replies: 0,
          rounds: [
            { index: 1, from: '2026-12-01', to: '2026-12-02', online: false, views: 50, watchlist: 0, replies: 0 },
            { index: 2, from: '2026-12-03', to: null, online: true, views: 6, watchlist: 0, replies: 0 },
          ],
        },
        {
          id: '9', ids: ['9'], title: 'Lampe', deleted: true, reposts: 0, views: 3, watchlist: 0, replies: 0,
          rounds: [{ index: 1, from: '2026-12-01', to: '2026-12-02', online: false, views: 3, watchlist: 0, replies: 0 }],
        },
      ]);
    });

    it('a chain of three rounds lists every round in repost order with its own figures and the online one open', async () => {
      await sync(day(1), { 1: entry(40, { replies: 2, watchlist: 1 }) });
      await sync(day(2), { 1: entry(50, { replies: 3, watchlist: 2 }) });
      await recordRepost(ws, 1, 2, new Date(day(3)));
      await sync(day(3), { 2: entry(0) });
      await sync(day(4), { 2: entry(30, { replies: 1 }) });
      await recordRepost(ws, 2, 3, new Date(day(5)));
      await sync(day(5), { 3: entry(0) });
      await sync(day(6), { 3: entry(12, { replies: 4, watchlist: 1 }) });
      const [row] = chainRows(ws);
      expect(row).toMatchObject({ id: '3', reposts: 2, views: 92, watchlist: 3, replies: 8 });
      expect(row.rounds.map((r) => [r.index, r.from, r.to, r.online, r.views, r.watchlist, r.replies])).toEqual([
        [1, '2026-12-01', '2026-12-02', false, 50, 2, 3],
        [2, '2026-12-03', '2026-12-04', false, 30, 0, 1],
        [3, '2026-12-05', null, true, 12, 1, 4],
      ]);
      expect(row.rounds.reduce((n, r) => n + r.views, 0)).toBe(row.views);
    });

    it('a whole chain that is gone is one deleted row with the title of its newest id', async () => {
      await sync(day(1), { 1: entry(10, { title: 'Alt' }) });
      await recordRepost(ws, 1, 2, new Date(day(2)));
      await sync(day(2), { 2: entry(1, { title: 'Neu' }) });
      await markStatsDeleted(ws, [2]);
      const [row] = chainRows(ws);
      expect(row).toMatchObject({ id: '2', ids: ['1', '2'], title: 'Neu', deleted: true, reposts: 1, views: 11, watchlist: 0, replies: 0 });
      // nothing is online any more: no round is open
      expect(row.rounds.map((r) => [r.index, r.online, r.views])).toEqual([[1, false, 10], [2, false, 1]]);
      expect(row.rounds.every((r) => r.to !== null)).toBe(true);
    });

    it('the history of the live id follows the chain: old ids\' days in date order, the repost days as markers', async () => {
      await sync(day(1), { 1: entry(40) });
      await sync(day(2), { 1: entry(50) });
      await recordRepost(ws, 1, 2, new Date(day(3)));
      await sync(day(3), { 2: entry(0) });
      await sync(day(4), { 2: entry(30) });
      await recordRepost(ws, 2, 3, new Date(day(5)));
      await sync(day(5), { 3: entry(0) });
      await sync(day(6), { 3: entry(12) });
      const { history, reposts } = chainHistory(ws, '3');
      expect(Object.entries(history).map(([d, v]) => [d, v.views])).toEqual([
        ['2026-12-01', 40], ['2026-12-02', 50], ['2026-12-03', 0], ['2026-12-04', 30], ['2026-12-05', 0], ['2026-12-06', 12],
      ]);
      expect(reposts).toEqual(['2026-12-03', '2026-12-05']);
      // an ad without a repost keeps just its own days and has no marker
      expect(chainHistory(ws, '99')).toEqual({ history: {}, reposts: [] });
    });

    it('on a day two ids of a chain share, the newer id\'s values stand', async () => {
      await sync(day(1), { 1: entry(40) });
      await recordRepost(ws, 1, 2, new Date(day(2)));
      await sync(day(2), { 1: entry(55), 2: entry(0) });
      await sync(day(3), { 2: entry(9) });
      const { history } = chainHistory(ws, '2');
      expect(Object.entries(history).map(([d, v]) => [d, v.views])).toEqual([['2026-12-01', 40], ['2026-12-02', 0], ['2026-12-03', 9]]);
    });

    it('a plain ad and an unmapped id have no repost marker; the old ids of a chain are one series', async () => {
      await sync(day(1), { 1: entry(5), 7: entry(1) });
      await sync(day(2), { 1: entry(6), 7: entry(2) });
      expect(chainHistory(ws, '7').reposts).toEqual([]);
      expect(Object.keys(chainHistory(ws, '7').history)).toEqual(['2026-12-01', '2026-12-02']);
      expect(chainHistory(ws, 'abc')).toEqual({ history: {}, reposts: [] });
    });

    it('an ad that expired out of current.json has no row, but its chain stays in the rounds', async () => {
      await sync('2025-01-10T10:00:00.000Z', { 1: entry(10, { title: 'Alt' }) });
      await sync('2025-01-11T10:00:00.000Z', {});
      await sync(day(1), { 2: entry(1, { title: 'Neu' }) });
      expect(chainRows(ws).map((r) => r.id)).toEqual([]);
      expect(loadRounds(ws).map((r) => r.id)).toEqual([1]);
    });
  });

  describe('expiry of deleted ads in current.json', () => {
    const at = (month: number) => `${2026 + Math.floor((month - 1) / 12)}-${String(((month - 1) % 12) + 1).padStart(2, '0')}-10T10:00:00.000Z`;
    const suggestion = { recommended: 1, min: 1, max: 2, offers: 1, for_input: 'a', fetched_at: '2026-01-10T00:00:00.000Z' };
    const priceIds = () => Object.keys(dataset<Record<string, unknown>>('price-suggestions', ws).read() ?? {});

    // One repost per month for 15 months: every month a new id replaces the old one.
    async function repostEveryMonth(months: number): Promise<void> {
      await recordPriceSuggestion(ws, 1, suggestion);
      for (let m = 1; m <= months; m++) {
        await sync(at(m), { [m]: entry(10 * m, { title: `Rad ${m}` }) });
        if (m < months) await recordRepost(ws, m, m + 1, new Date(at(m)));
      }
    }

    it('a repost sequence does not grow current.json: ads older than the "Anzeigen" period leave it, the rounds keep the history', async () => {
      await repostEveryMonth(15); // default period: 1 year; ids 1 and 2 were last seen before 2026-03-10
      const ids = Object.keys(currentDoc().ads).map(Number).sort((a, b) => a - b);
      expect(ids).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
      expect(currentDoc().ads['3']).toMatchObject({ last_title: 'Rad 3', deleted_at: expect.any(String) });
      expect(loadRounds(ws).map((r) => r.id)).toEqual(expect.arrayContaining([1, 2, 3, 14]));
      expect(loadRounds(ws)).toHaveLength(14);
      expect(adChains(ws)).toHaveLength(1);
      expect(adChains(ws)[0]).toMatchObject({ reposts: 14 });
      expect(priceIds()).toEqual([]);
    }, 30_000);

    it('keeps a deleted ad until its last day is older than the period, and everything with "unbegrenzt"', async () => {
      await recordPriceSuggestion(ws, 1, suggestion);
      await sync(at(1), { 1: entry(5), 2: entry(5) });
      await sync(at(2), { 2: entry(6) });
      expect(Object.keys(currentDoc().ads).sort()).toEqual(['1', '2']);
      await setSetting(ws, 'storage.retention.ads', 'unlimited');
      await sync(at(30), { 2: entry(7) });
      expect(Object.keys(currentDoc().ads).sort()).toEqual(['1', '2']);
      expect(priceIds()).toEqual(['1']);
    });

    it('the daily close drops them too, without a sync', async () => {
      await recordPriceSuggestion(ws, 1, suggestion);
      await sync(at(1), { 1: entry(5), 2: entry(5) });
      await sync(at(2), { 2: entry(6) });
      await setSetting(ws, 'storage.retention.ads', '1m');
      await closeStatsDay(ws, new Date(at(4)));
      expect(Object.keys(currentDoc().ads)).toEqual(['2']);
      expect(priceIds()).toEqual([]);
      expect(adHistory(ws).get('1')).toBeDefined();
    });
  });

  describe('writers', () => {
    it('concurrent changes run one after another on the latest state', async () => {
      await sync(day0, { 1: entry(0) });
      await Promise.all([
        ...Array.from({ length: 10 }, () => updateStatsCurrent(ws, (doc) => { doc.ads['1'].current.views += 1; })),
        sync('2026-12-16T11:00:00.000Z', { 1: entry(100) }),
        ...Array.from({ length: 10 }, () => updateStatsCurrent(ws, (doc) => { doc.ads['1'].current.watchlist += 1; })),
      ]);
      // the sync replaced the state after the first ten changes; the later ones act on what it stored
      expect(currentDoc().ads['1'].current).toMatchObject({ views: 100, watchlist: 10 });
    });

    it('a state of a newer format is read but never written, and says so', async () => {
      await sync(day0, { 1: entry(5) });
      const file = path.join(statsDir(), 'current.json');
      const future = { ...JSON.parse(fs.readFileSync(file, 'utf-8')), version: 2 };
      fs.writeFileSync(file, JSON.stringify(future));
      expect(await sync('2026-12-17T10:00:00.000Z', { 1: entry(9) })).toBe(false);
      expect(fs.existsSync(path.join(statsDir(), '2026-12.json'))).toBe(false);
      expect(JSON.parse(fs.readFileSync(file, 'utf-8'))).toEqual(future);
      expect(loadStats(ws).ads['1'].current.views).toBe(5);
    });

    it('an empty list does not touch the ads; the quota alone is stored', async () => {
      await sync(day0, { 1: entry(5) });
      const quota = { buckets: [] as [], fetched_at: '2026-12-16T10:00:00.000Z' };
      await recordQuota(ws, quota);
      expect(loadStats(ws).quota).toEqual(quota);
      expect(Object.keys(loadStats(ws).ads)).toEqual(['1']);
    });
  });

  describe('closed ads and recent history', () => {
    it('once the closing round is stored the gone ad keeps only what its views need', async () => {
      await sync('2026-12-16T08:00:00.000Z', { 1: entry(5, { title: 'Rad', url: 'https://x.test/1', ka_order: 3 }), 2: entry(3) });
      await recordPriceSuggestion(ws, 1, { recommended: 1, min: 1, max: 2, offers: 1, for_input: 'a', fetched_at: '2026-12-16T00:00:00.000Z' });
      await sync('2026-12-17T08:00:00.000Z', { 2: entry(4) });
      const gone = currentDoc().ads['1'] as unknown as Record<string, unknown>;
      expect(Object.keys(gone).sort()).toEqual(['current', 'deleted_at', 'last_title', 'seen_day']);
      expect(gone.current).toEqual({ views: 5, watchlist: 0, replies: 0, state: 'active', expires_at: '1.1.2027', activated_at: null });
      expect(gone.last_title).toBe('Rad');
      await sync('2026-12-18T08:00:00.000Z', { 2: entry(5) });
      await markStatsDeleted(ws, [2]);
      expect(Object.keys((currentDoc().ads['2'] as unknown as Record<string, unknown>).current as object)).not.toContain('url');
      expect(adHistory(ws).get('1')).toEqual({ '2026-12-16': expect.objectContaining({ views: 5 }) });
    });

    it('recentHistory stops at the first recorded day: a short-history ad does not read the older months', async () => {
      const histories = Object.fromEntries(['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'].map((m) => [m, `${m}-10`]));
      seedAdStats(ws, {
        last_updated: '2026-12-10T10:00:00.000Z',
        ads: {
          1: { current: entry(1), history: { ...Object.fromEntries(Object.values(histories).map((d, i) => [d, entry(i)])), '2026-12-09': entry(9) } },
          2: { current: entry(1), history: { '2026-12-08': entry(1), '2026-12-09': entry(2) } },
        },
      });
      const ds = dataset('ad-stats', ws);
      for (const m of ds.months()) {
        if (m < '2026-12') await ds.summarize(m);
        const file = path.join(statsDir(), `${m}.json`);
        fs.utimesSync(file, new Date(Date.now() + 5000), new Date(Date.now() + 5000)); // drop the cached parse
      }
      const reads = vi.spyOn(fs, 'readFileSync');
      const short = recentHistory(ws, ['2'], 8).get('2')!;
      const monthReads = () => reads.mock.calls.filter(([f]) => /\d{4}-\d{2}\.json$/.test(String(f))).length;
      expect(Object.keys(short).sort()).toEqual(['2026-12-08', '2026-12-09', '2026-12-10']);
      expect(monthReads()).toBeLessThanOrEqual(1);
      // the long-history ad still gets its older days
      expect(Object.keys(recentHistory(ws, ['1'], 8).get('1')!)).toHaveLength(8);
    });
  });

  describe('month file layout', () => {
    it('keeps field names and ids once per month: one array per value, null where an ad has no value', async () => {
      await sync('2026-12-15T10:00:00.000Z', { 1: entry(5) });
      await sync('2026-12-16T10:00:00.000Z', { 1: entry(6), 2: entry(1) });
      await sync('2026-12-17T10:00:00.000Z', { 2: entry(2) });
      await sync('2026-12-18T10:00:00.000Z', { 2: entry(3) });
      const doc = JSON.parse(fs.readFileSync(path.join(statsDir(), '2026-12.json'), 'utf-8'));
      expect(doc).toMatchObject({ name: 'ad-stats', version: 1, month: '2026-12', days: ['2026-12-15', '2026-12-16', '2026-12-17'] });
      expect(doc.ads['1'].views).toEqual([5, 6, null]);
      expect(doc.ads['2'].views).toEqual([null, 1, 2]);
      expect(doc.ads['2'].at).toEqual([null, 660, 660]);
      expect(Object.keys(doc.ads['1'])).toEqual(['views', 'watchlist', 'replies', 'state', 'expires_at', 'at']);
    });
  });
});

describe('adStatsCodec', () => {
  it('round-trips days with gaps, missing expiry and minutes', () => {
    const entries = [
      { at: '2026-12-01', value: { 7: { views: 1, watchlist: 2, replies: 3, state: 'active', expires_at: null }, 8: { views: 0, watchlist: 0, replies: 0, state: 'paused', expires_at: '5.1.2027', at: 90 } } },
      { at: '2026-12-02', value: { 8: { views: 2, watchlist: 0, replies: 0, state: 'paused', expires_at: '5.1.2027', at: 0 } } },
    ] as { at: string; value: DayEntry }[];
    const doc = adStatsCodec.encodeMonth(entries, { name: 'ad-stats', version: 1, month: '2026-12' });
    expect(adStatsCodec.decodeMonth(JSON.parse(JSON.stringify(doc)))).toEqual(entries);
  });

  it('refuses a document that is not a month of the ad history', () => {
    expect(() => adStatsCodec.decodeMonth({ version: 1, entries: [] })).toThrow();
  });
});

describe.skipIf(!process.env.STORE_BENCH)('1,000 ads over a year (STORE_BENCH=1)', () => {
  it('"1J" for 1,000 ads takes less than 200 ms with the summaries of closed months', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-stats-bench-'));
    vi.stubEnv('BOT_DIR', dir);
    try {
      const ds = dataset<unknown, DayEntry>('ad-stats', dir);
      const start = Date.UTC(2026, 0, 1);
      const days: { at: string; value: DayEntry }[] = [];
      for (let d = 0; d < 365; d++) {
        const at = new Date(start + d * 86_400_000).toISOString().slice(0, 10);
        const value: DayEntry = {};
        for (let id = 0; id < 1000; id++) value[String(5_000_000_000 + id)] = { views: d * 3 + id, watchlist: id % 7, replies: d % 5, state: 'active', expires_at: '1.1.2027', at: 600 };
        days.push({ at, value });
      }
      for (const month of new Set(days.map((x) => x.at.slice(0, 7)))) await ds.append(days.filter((x) => x.at.startsWith(month)));
      for (const month of ds.months()) await ds.summarize(month);
      await dataset('ad-stats', dir).write({ last_updated: '', day: '', ads: {} });
      const t0 = performance.now();
      const totals = dailyTotals(dir);
      const ms = performance.now() - t0;
      console.log(`1J for 1,000 ads: ${ms.toFixed(1)} ms (${totals.length} days)`);
      expect(totals.length).toBe(364);
      expect(ms).toBeLessThan(200);
    } finally {
      vi.unstubAllEnvs();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
