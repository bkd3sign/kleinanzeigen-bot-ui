// @vitest-environment node
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentStats } from '@/lib/stats/current-stats';
import { loadStats } from '@/lib/stats/stats-fetcher';
import type { StatsFile } from '@/types/stats';
import { dataset } from '../dataset';
import { closeStatsDay, recordSync } from '../ad-stats';
import { migrateAll } from '../migrate';
import { REGISTRY } from '../registry';
import { adHistory, adChains, dailyTotals, loadEvents, loadRounds } from '../views/ad-stats';
import { referenceDailyTotals } from './ad-stats-reference';

const FIXTURE = path.join(__dirname, 'fixtures', 'legacy', 'ad-stats.json');
const entry = (o: Record<string, unknown> = {}) => ({ views: 1, watchlist: 0, replies: 0, state: 'active', expires_at: '1.1.2027', activated_at: null, ...o });

let root: string;
const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const journalOf = (ws: string) => JSON.parse(fs.readFileSync(path.join(ws, '.data', 'migration.json'), 'utf-8')).datasets as Record<string, { status: string; count: number; reason?: string }>;
const writeLegacy = (ws: string, doc: unknown) => {
  fs.mkdirSync(ws, { recursive: true });
  const file = path.join(ws, '.ad-stats.json');
  fs.writeFileSync(file, typeof doc === 'string' ? doc : JSON.stringify(doc));
  return file;
};
const WITH_SIDE_DATASETS = ['ad-stats', 'quota', 'price-suggestions'];
const run = (ws: string, names: string[] = ['ad-stats']) =>
  migrateAll({ botDir: root, workspaces: [ws], entries: REGISTRY.filter((e) => names.includes(e.name)), settings: [] });
/** Every file below `dir` with its content hash. */
const tree = (dir: string): Record<string, string> => {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out[path.relative(dir, p)] = sha(p);
    }
  };
  walk(dir);
  return out;
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ad-stats-migrate-'));
  vi.stubEnv('BOT_DIR', root);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the anonymised real file', () => {
  it('holds no value the anonymiser does not know (the committed fixture passes its own check)', () => {
    const doc = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'));
    const strings: string[] = [];
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) n.forEach(walk);
      else if (n && typeof n === 'object') Object.values(n).forEach(walk);
      else if (typeof n === 'string') strings.push(n);
    };
    walk(doc);
    const known = /^(Text \d+|https:\/\/example\.test\/p\/\d+|active|paused|expired|CONSUMER_GOODS|VEHICLE_PARTS|\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?|\d{1,2}\.\d{1,2}\.\d{4})$/;
    expect(strings.filter((s) => !known.test(s))).toEqual([]);
    expect(Object.keys(doc.ads).every((id) => /^5\d{9}$/.test(id))).toBe(true);
  });
});

describe.each([
  ['single user (workspace = BOT_DIR)', (r: string) => r],
  ['multi user (workspace = BOT_DIR/users/anna)', (r: string) => path.join(r, 'users', 'anna')],
])('migration of .ad-stats.json, %s', (_layout, workspaceOf) => {
  let ws: string;
  beforeEach(() => {
    ws = workspaceOf(root);
    fs.mkdirSync(ws, { recursive: true });
  });

  describe('the anonymised real file', () => {
    const legacy = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8')) as StatsFile;
    const entries = Object.values(legacy.ads).reduce((n, a) => n + Object.keys(a.history).length, 0);

    it('moves every ad and every day, leaves the legacy file byte-identical, and a second run changes nothing', async () => {
      const file = writeLegacy(ws, fs.readFileSync(FIXTURE, 'utf-8'));
      const before = sha(file);
      const report = await run(ws);
      expect(report.failed).toBe(0);
      expect(journalOf(ws)['ad-stats']).toMatchObject({ status: 'done', count: Object.keys(legacy.ads).length + entries });
      expect(sha(file)).toBe(before);

      const history = adHistory(ws);
      expect(history.size).toBe(Object.keys(legacy.ads).length);
      let days = 0;
      for (const [id, record] of Object.entries(legacy.ads)) {
        const stored = history.get(id)!;
        days += Object.keys(stored).length;
        for (const [day, h] of Object.entries(record.history)) {
          // the day of the last sync comes from the current state, which equals it in a file the app wrote
          expect(stored[day], `${id} ${day}`).toEqual({ views: h.views, watchlist: h.watchlist, replies: h.replies, state: h.state, expires_at: h.expires_at });
        }
      }
      expect(days).toBe(entries);

      const stored = tree(path.join(ws, '.data'));
      await run(ws);
      expect(tree(path.join(ws, '.data'))).toEqual(stored);
    });

    it('shows the same figures as before: per-day totals and the values of every ad', async () => {
      writeLegacy(ws, fs.readFileSync(FIXTURE, 'utf-8'));
      await run(ws, WITH_SIDE_DATASETS);
      expect(dailyTotals(ws)).toEqual(referenceDailyTotals(Object.fromEntries(Object.entries(legacy.ads).map(([id, a]) => [id, a.history]))));
      // `currentStats` of the file as the old reader built it, against the one built from the dataset
      const migrated = loadStats(ws);
      expect(currentStats(migrated).ads).toEqual(currentStats(legacy).ads);
      expect(migrated.last_updated).toBe(legacy.last_updated);
      expect(migrated.quota).toEqual(legacy.quota);
      expect(Object.fromEntries(Object.entries(migrated.ads).map(([id, a]) => [id, a.price_suggestion]))).toEqual(
        Object.fromEntries(Object.entries(legacy.ads).map(([id, a]) => [id, a.price_suggestion])),
      );
    });

    it('closed months get their summary on the first close of a day, and the figures stay equal', async () => {
      writeLegacy(ws, fs.readFileSync(FIXTURE, 'utf-8'));
      await run(ws);
      const before = dailyTotals(ws);
      const result = await closeStatsDay(ws, new Date('2027-03-01T10:00:00.000Z'));
      expect(result.summarized).toBeGreaterThanOrEqual(1);
      expect(dailyTotals(ws)).toEqual(before);
    });
  });

  it('a file of the first versions (history as an array, no schema version) moves with date-keyed days', async () => {
    writeLegacy(ws, { last_updated: '2026-01-02T00:00:00Z', ads: { 1: { current: entry({ views: 5 }), history: [{ at: '2026-01-01T08:00:00Z', views: 3 }, { views: 4 }] } } });
    await run(ws);
    expect(loadStats(ws).ads['1'].history).toEqual({
      '2026-01-01': { views: 3, watchlist: 0, replies: 0, state: 'unknown', expires_at: null },
      '2026-01-02': { views: 5, watchlist: 0, replies: 0, state: 'active', expires_at: '1.1.2027' },
    });
    // the ad plus its one day with a date; the element without one is dropped
    expect(journalOf(ws)['ad-stats']).toMatchObject({ status: 'done', count: 2 });
  });

  it('days that are not dates are left out of the count and of the history', async () => {
    writeLegacy(ws, { last_updated: '', ads: { 1: { current: entry(), history: { '2026-01-01': entry({ views: 2 }), yesterday: entry() } } } });
    await run(ws);
    expect(journalOf(ws)['ad-stats']).toMatchObject({ status: 'done', count: 2 });
    expect(Object.keys(adHistory(ws).get('1')!)).toEqual(['2026-01-01']);
  });

  it('keeps sections the sync does not own with the ad; quota and price recommendations move to their datasets', async () => {
    const suggestion = { recommended: 10, min: 5, max: 20, offers: 3, for_input: 'x', fetched_at: '2026-01-01T00:00:00.000Z' };
    const quota = { buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 1, liveAds: null }], fetched_at: '2026-01-01T00:00:00.000Z' };
    writeLegacy(ws, { last_updated: '', ads: { 1: { current: entry({ title: 'Rad' }), history: {}, price_suggestion: suggestion, future_key: { a: 1 } } }, quota });
    await run(ws, WITH_SIDE_DATASETS);
    const doc = dataset<{ ads: Record<string, Record<string, unknown>> }>('ad-stats', ws).read()!;
    expect(doc.ads['1']).toMatchObject({ future_key: { a: 1 }, last_title: 'Rad' });
    expect(doc.ads['1']).not.toHaveProperty('price_suggestion');
    expect(doc).not.toHaveProperty('quota');
    expect(dataset('quota', ws).read()).toEqual(quota);
    expect(dataset('quota', ws).entriesOf('2026-01')).toEqual([{ at: '2026-01-01', value: { buckets: quota.buckets } }]);
    expect(dataset('price-suggestions', ws).read()).toEqual({ 1: suggestion });
    expect(dataset('price-suggestions', ws).entriesOf('2026-01')).toEqual([{ at: '2026-01-01', value: { 1: { recommended: 10, min: 5, max: 20, offers: 3 } } }]);
    expect(journalOf(ws)).toMatchObject({ quota: { status: 'done', count: 1 }, 'price-suggestions': { status: 'done', count: 1 } });
  });

  it('a current file of the ad-stats dataset still holding quota and recommendations hands them over, and wins over the legacy file', async () => {
    const old = { buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 9, liveAds: null }], fetched_at: '2025-12-01T00:00:00.000Z' };
    const fresh = { buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 2, liveAds: null }], fetched_at: '2026-12-15T09:00:00.000Z' };
    const suggestion = { recommended: 7, min: 4, max: 9, offers: 2, for_input: 'k', fetched_at: '2026-12-14T09:00:00.000Z' };
    writeLegacy(ws, { last_updated: '', ads: { 1: { current: entry(), history: {}, price_suggestion: { ...suggestion, recommended: 1 } } }, quota: old });
    fs.mkdirSync(path.join(ws, '.data', 'ad-stats'), { recursive: true });
    fs.writeFileSync(
      path.join(ws, '.data', 'ad-stats', 'current.json'),
      JSON.stringify({ name: 'ad-stats', version: 1, value: { last_updated: '', day: '', ads: { 1: { current: entry(), price_suggestion: suggestion } }, quota: fresh } }),
    );
    await run(ws, WITH_SIDE_DATASETS);
    expect(dataset('quota', ws).read()).toEqual(fresh);
    expect(dataset('price-suggestions', ws).read()).toEqual({ 1: suggestion });
  });

  it('an empty file or one without ads moves as an empty state', async () => {
    writeLegacy(ws, {});
    await run(ws);
    expect(journalOf(ws)['ad-stats']).toMatchObject({ status: 'done', count: 0 });
    expect(loadStats(ws)).toMatchObject({ last_updated: '', ads: {} });
  });

  it('both exist: the dataset wins and the legacy file stays', async () => {
    const file = writeLegacy(ws, { last_updated: '', ads: { 1: { current: entry(), history: {} } } });
    await recordSync(ws, [{ id: 9, entry: entry({ title: 'Neu' }) as never }], new Date('2026-12-16T10:00:00.000Z'));
    const before = sha(file);
    await run(ws);
    expect(journalOf(ws)['ad-stats']).toMatchObject({ status: 'skipped', reason: 'Ziel vorhanden' });
    expect(Object.keys(loadStats(ws).ads)).toEqual(['9']);
    expect(sha(file)).toBe(before);
  });

  it('a broken file is copied to .data/broken, the state stays empty, the journal says failed', async () => {
    const file = writeLegacy(ws, '{ not json');
    await run(ws);
    expect(journalOf(ws)['ad-stats']).toMatchObject({ status: 'failed' });
    expect(fs.readdirSync(path.join(ws, '.data', 'broken')).some((f) => f.startsWith('ad-stats-'))).toBe(true);
    expect(fs.readFileSync(file, 'utf-8')).toBe('{ not json');
    expect(loadStats(ws)).toEqual({ last_updated: '', ads: {} });
  });

  it('a file of a newer version is skipped and left alone', async () => {
    const file = writeLegacy(ws, { schema_version: 2, last_updated: '', ads: {} });
    const before = sha(file);
    await run(ws);
    expect(journalOf(ws)['ad-stats']).toMatchObject({ status: 'skipped', reason: 'Neuere Version' });
    expect(sha(file)).toBe(before);
    expect(fs.existsSync(path.join(ws, '.data', 'ad-stats'))).toBe(false);
  });

  it('no legacy file: nothing is created', async () => {
    await run(ws);
    expect(journalOf(ws)['ad-stats']).toMatchObject({ status: 'skipped', reason: 'keine Quelldatei' });
    expect(fs.existsSync(path.join(ws, '.data', 'ad-stats'))).toBe(false);
  });
});

describe.each([
  ['single user (workspace = BOT_DIR)', (r: string) => r],
  ['multi user (workspace = BOT_DIR/users/anna)', (r: string) => path.join(r, 'users', 'anna')],
])('reposts found in the bot log, %s', (_layout, workspaceOf) => {
  let ws: string;
  const log = (file: string, lines: string[]) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, lines.join('\n'));
  };
  const botLog = () => path.join(root, 'kleinanzeigen-bot.log');
  const runRenames = () => run(ws, ['ad-stats-events', 'ad-rounds']);

  beforeEach(() => {
    ws = workspaceOf(root);
    fs.mkdirSync(ws, { recursive: true });
  });

  it('backfills events and rounds of the chains that touch an ad of this workspace, in German and English lines', async () => {
    writeLegacy(ws, {
      last_updated: '2026-06-03T10:00:00.000Z',
      ads: {
        3: { current: entry({ views: 4 }), history: { '2026-06-02': entry({ views: 2 }), '2026-06-03': entry({ views: 4 }) } },
        // the first id of the chain still has history: its round gets the figures
        1: { current: entry(), history: { '2026-05-20': entry({ views: 10, replies: 1 }), '2026-05-30': entry({ views: 40, watchlist: 2, replies: 3 }) } },
      },
    });
    log(botLog(), [
      '2026-05-31 12:00:00,123 [INFO] Lokale Pfadumbenennung (ID 1 -> ID 2): ad_1 -> ad_2',
      '2026-05-31 12:00:00,123 [INFO] Lokale Pfadumbenennung (ID 1 -> ID 2): ad_1 -> ad_2', // the same line twice
      '2026-06-02 08:15:30,000 [INFO] Local path renaming (ID 2 -> ID 3 (YAML had ID 1)): ad_2 -> ad_3',
      // another account's ad: not ours
      '2026-06-02 09:00:00,000 [INFO] Lokale Pfadumbenennung (ID 70 -> ID 71): x -> y',
      'unrelated line',
    ]);
    const report = await runRenames();
    expect(report.failed).toBe(0);
    expect(journalOf(ws)['ad-stats-events']).toMatchObject({ status: 'done', count: 2 });
    expect(journalOf(ws)['ad-rounds']).toMatchObject({ status: 'done', count: 2 });
    expect(loadEvents(ws)).toEqual([
      { at: '2026-05-31T10:00:00.000Z', from: 1, to: 2, round: 1 },
      { at: '2026-06-02T06:15:30.000Z', from: 2, to: 3, round: 2 },
    ]);
    expect(loadRounds(ws)).toEqual([
      { id: 1, chain: 1, start: '2026-05-20', end: '2026-05-30', views: 40, watchlist: 2, replies: 3 },
      { id: 2, chain: 1, start: null, end: '2026-06-02' },
    ]);
    const chain = adChains(ws).find((c) => c.ids.includes(3))!;
    expect(chain).toMatchObject({ chain: 1, ids: [1, 2, 3], reposts: 2 });
  });

  it('reads the workspace\'s own log too, once per line, and a second run changes nothing', async () => {
    writeLegacy(ws, { last_updated: '', ads: { 8: { current: entry(), history: {} } } });
    log(path.join(ws, 'kleinanzeigen-bot.log'), ['2026-06-01 12:00:00,000 [INFO] Lokale Pfadumbenennung (ID 7 -> ID 8): a -> b']);
    await runRenames();
    expect(loadEvents(ws)).toEqual([{ at: '2026-06-01T10:00:00.000Z', from: 7, to: 8, round: 1 }]);
    const stored = tree(path.join(ws, '.data'));
    await runRenames();
    expect(tree(path.join(ws, '.data'))).toEqual(stored);
  });

  it('winter and summer lines convert from Berlin time', async () => {
    writeLegacy(ws, { last_updated: '', ads: { 2: { current: entry(), history: {} }, 4: { current: entry(), history: {} } } });
    log(botLog(), [
      '2026-01-15 12:00:00,000 [INFO] Lokale Pfadumbenennung (ID 1 -> ID 2): a',
      '2026-07-15 12:00:00,000 [INFO] Lokale Pfadumbenennung (ID 3 -> ID 4): a',
    ]);
    await runRenames();
    expect(loadEvents(ws).map((e) => e.at)).toEqual(['2026-01-15T11:00:00.000Z', '2026-07-15T10:00:00.000Z']);
  });

  it('no log lines, or none of this workspace: nothing is created', async () => {
    writeLegacy(ws, { last_updated: '', ads: { 5: { current: entry(), history: {} } } });
    await runRenames();
    expect(journalOf(ws)['ad-stats-events']).toMatchObject({ status: 'skipped', reason: 'keine Quelldatei' });
    log(botLog(), ['2026-06-01 12:00:00,000 [INFO] Lokale Pfadumbenennung (ID 70 -> ID 71): a']);
    fs.rmSync(path.join(ws, '.data'), { recursive: true });
    await runRenames();
    expect(journalOf(ws)['ad-rounds']).toMatchObject({ status: 'skipped' });
    expect(fs.existsSync(path.join(ws, '.data', 'ad-rounds.json'))).toBe(false);
  });
});
