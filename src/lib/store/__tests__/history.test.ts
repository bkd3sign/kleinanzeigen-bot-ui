// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '@/types/bot';
import type { PriceSuggestion, StatsQuota } from '@/types/stats';
import { recordRepost, recordSync } from '../ad-stats';
import { dataset } from '../dataset';
import { clearHistory, jobRunOf, recordJobRun, recordMessageCounts, recordPriceSuggestion, recordQuota, recordReputation } from '../history';
import type { JobRun, MessageCounts, PriceDay, QuotaDay, ReputationValues } from '../history-datasets';
import { JOB_RUNS_MAX } from '../history-datasets';
import { migrateAll } from '../migrate';
import { REGISTRY } from '../registry';
import { prune } from '../retention';
import { setSetting } from '../settings';
import { readReputation, reputationWindow } from '../views/reputation';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'history-'));
  vi.stubEnv('BOT_DIR', root);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
  fs.rmSync(root, { recursive: true, force: true });
});

const entriesOf = <E>(name: string, ws: string): { at: string; value: E }[] => {
  const ds = dataset<unknown, E>(name, ws);
  return ds.months().flatMap(m => ds.entriesOf(m));
};

describe.each([
  ['single user (workspace = BOT_DIR)', (r: string) => r],
  ['multi user (workspace = BOT_DIR/users/anna)', (r: string) => path.join(r, 'users', 'anna')],
])('history datasets, %s', (_layout, workspaceOf) => {
  let ws: string;
  beforeEach(() => {
    ws = workspaceOf(root);
    fs.mkdirSync(ws, { recursive: true });
  });

  describe('reputation', () => {
    const figures = (over: ReputationValues = {}): ReputationValues => ({ ratingCount: 10, averageRating: 4.8, followers: 3, ...over });

    it('one entry per day: a later call on the same day replaces it', async () => {
      await recordReputation(ws, figures(), new Date('2026-12-16T06:00:00.000Z'));
      await recordReputation(ws, figures({ ratingCount: 11 }), new Date('2026-12-16T15:00:00.000Z'));
      await recordReputation(ws, figures({ ratingCount: 12 }), new Date('2026-12-17T06:00:00.000Z'));
      expect(entriesOf<ReputationValues>('reputation', ws).map(e => [e.at, e.value.ratingCount])).toEqual([['2026-12-16', 11], ['2026-12-17', 12]]);
      expect(dataset('reputation', ws).read()).toMatchObject({ ratingCount: 12, at: '2026-12-17T06:00:00.000Z' });
    });

    it('takes the day in the app time zone: 00:30 in Berlin belongs to the new day', async () => {
      await recordReputation(ws, figures(), new Date('2026-12-16T23:30:00.000Z'));
      await recordReputation(ws, figures({ followers: 9 }), new Date('2026-06-15T22:30:00.000Z'));
      expect(entriesOf('reputation', ws).map(e => e.at)).toEqual(['2026-06-16', '2026-12-17']);
    });

    it('writes nothing without a rating, an average or followers', async () => {
      expect(await recordReputation(ws, { replySpeed: '1h', onlineAds: 4 })).toBe(false);
      expect(fs.existsSync(path.join(ws, '.data', 'reputation'))).toBe(false);
    });

    it('keeps the profile figures but no identity data', async () => {
      await recordReputation(ws, { ...figures(), totalAds: 90, onlineAds: 12, replySpeed: '2h', badges: [{ name: 'rating', level: 2 }] }, new Date('2026-12-16T06:00:00.000Z'));
      expect(entriesOf('reputation', ws)[0].value).toEqual({ ratingCount: 10, averageRating: 4.8, followers: 3, totalAds: 90, onlineAds: 12, replySpeed: '2h', badges: [{ name: 'rating', level: 2 }] });
    });

    it('the window holds the days of the range plus the latest earlier day as the starting value', async () => {
      for (const [day, count] of [['2026-09-01', 0], ['2026-10-01', 1], ['2026-11-20', 5], ['2026-12-10', 8], ['2026-12-16', 9]] as const) {
        await recordReputation(ws, figures({ ratingCount: count }), new Date(`${day}T10:00:00.000Z`));
      }
      const now = new Date('2026-12-16T12:00:00.000Z');
      expect(readReputation(ws, 30, now).map(e => [e.date, e.ratingCount])).toEqual([['2026-10-01', 1], ['2026-11-20', 5], ['2026-12-10', 8], ['2026-12-16', 9]]);
      expect(readReputation(ws, 365, now).map(e => e.date)).toEqual(['2026-09-01', '2026-10-01', '2026-11-20', '2026-12-10', '2026-12-16']);
      // nothing inside the window: the last known day stands alone
      expect(readReputation(ws, 30, new Date('2027-03-01T12:00:00.000Z')).map(e => e.date)).toEqual(['2026-12-16']);
    });
  });

  describe('quota', () => {
    const quota = (newAds: number, at: string): StatsQuota => ({ buckets: [{ bucket: 'CONSUMER_GOODS', newAds, liveAds: null }], fetched_at: at });

    it('an entry only when the buckets changed; the current state always follows the sync', async () => {
      expect(await recordQuota(ws, quota(48, '2026-12-16T08:00:00.000Z'))).toBe(true);
      expect(await recordQuota(ws, quota(48, '2026-12-16T12:00:00.000Z'))).toBe(false);
      expect(await recordQuota(ws, quota(48, '2026-12-17T08:00:00.000Z'))).toBe(false);
      expect(dataset('quota', ws).read()).toEqual(quota(48, '2026-12-17T08:00:00.000Z'));
      expect(entriesOf('quota', ws)).toEqual([{ at: '2026-12-16', value: { buckets: quota(48, '').buckets } }]);
    });

    it('one entry per day: a second change on the same day replaces the first', async () => {
      await recordQuota(ws, quota(48, '2026-12-16T08:00:00.000Z'));
      await recordQuota(ws, quota(49, '2026-12-16T12:00:00.000Z'));
      await recordQuota(ws, quota(50, '2026-12-17T08:00:00.000Z'));
      expect(entriesOf<QuotaDay>('quota', ws).map(e => [e.at, e.value.buckets[0].newAds])).toEqual([['2026-12-16', 49], ['2026-12-17', 50]]);
    });
  });

  describe('price recommendations', () => {
    const suggestion = (recommended: number, at: string, over: Partial<PriceSuggestion> = {}): PriceSuggestion => ({ recommended, min: recommended - 10, max: recommended + 10, offers: 5, for_input: 'k', fetched_at: at, ...over });

    it('an entry only when the figures changed; a repeat or a new fetch time alone writes none', async () => {
      expect(await recordPriceSuggestion(ws, 1, suggestion(100, '2026-12-10T08:00:00.000Z'))).toBe(true);
      expect(await recordPriceSuggestion(ws, 1, suggestion(100, '2026-12-17T08:00:00.000Z', { for_input: 'other' }))).toBe(false);
      expect(await recordPriceSuggestion(ws, 1, suggestion(120, '2026-12-18T08:00:00.000Z'))).toBe(true);
      expect(entriesOf<PriceDay>('price-suggestions', ws).map(e => [e.at, e.value['1'].recommended])).toEqual([['2026-12-10', 100], ['2026-12-18', 120]]);
      // the stored recommendation is the latest one, with its fetch time
      expect(dataset<Record<string, PriceSuggestion>>('price-suggestions', ws).read()?.['1']).toEqual(suggestion(120, '2026-12-18T08:00:00.000Z'));
    });

    it('one entry per day holds every ad that changed that day', async () => {
      await recordPriceSuggestion(ws, 1, suggestion(100, '2026-12-10T08:00:00.000Z'));
      await recordPriceSuggestion(ws, 2, suggestion(50, '2026-12-10T08:00:05.000Z'));
      const entries = entriesOf<PriceDay>('price-suggestions', ws);
      expect(entries).toHaveLength(1);
      expect(Object.keys(entries[0].value).sort()).toEqual(['1', '2']);
    });
  });

  describe('message counts', () => {
    const counts = (unread: number, conversations = 7): MessageCounts => ({ unread, conversations });

    it('one entry per day (the last reading), written when the counts changed or the day is new', async () => {
      expect(await recordMessageCounts(ws, counts(3), new Date('2026-12-16T08:00:00.000Z'))).toBe(true);
      expect(await recordMessageCounts(ws, counts(3), new Date('2026-12-16T09:00:00.000Z'))).toBe(false);
      expect(await recordMessageCounts(ws, counts(0), new Date('2026-12-16T18:00:00.000Z'))).toBe(true);
      expect(await recordMessageCounts(ws, counts(0), new Date('2026-12-17T08:00:00.000Z'))).toBe(true);
      expect(entriesOf<MessageCounts>('messages-counts', ws)).toEqual([
        { at: '2026-12-16', value: counts(0) },
        { at: '2026-12-17', value: counts(0) },
      ]);
    });
  });

  describe('bot runs', () => {
    const job = (over: Partial<Job> = {}): Job => ({
      job_id: 'job-1', command: 'publish --ads=due', status: 'completed', started_at: '2026-12-16T10:00:00.000Z', finished_at: '2026-12-16T10:02:30.000Z',
      output: 'Titel: Geheimes Fahrrad', user_id: 'u1', workspace: ws, ...over,
    });

    it('stores command, result, duration and rejections and no ad text', async () => {
      const issues = [{ title: 'Geheimes Fahrrad' }, { title: 'Noch eines' }] as unknown as Job['ad_issues'];
      expect(await recordJobRun(ws, job({ status: 'completed_with_errors', ad_issues: issues }))).toBe(true);
      const [stored] = entriesOf<JobRun>('jobs', ws);
      expect(stored).toEqual({ at: '2026-12-16T10:02:30.000Z', value: { id: 'job-1', command: 'publish --ads=due', result: 'completed_with_errors', durationMs: 150000, rejections: 2 } });
      expect(JSON.stringify(stored)).not.toContain('Fahrrad');
    });

    it('a run that is written twice stays one entry', async () => {
      await recordJobRun(ws, job());
      expect(await recordJobRun(ws, job())).toBe(false);
      await recordJobRun(ws, job({ job_id: 'job-2', finished_at: '2026-12-16T11:00:00.000Z' }));
      expect(entriesOf<JobRun>('jobs', ws).map(e => e.value.id)).toEqual(['job-1', 'job-2']);
    });

    it('names a cancelled run, and a run without a finish time ends now', () => {
      expect(jobRunOf(job({ status: 'failed', exit_code: -1 })).run.result).toBe('cancelled');
      const now = new Date('2026-12-16T10:01:00.000Z');
      expect(jobRunOf(job({ finished_at: undefined }), now)).toMatchObject({ at: now.toISOString(), run: { durationMs: 60000 } });
    });

    it('keeps the newest runs only: older entries beyond the cap go, within the cap nothing does', async () => {
      const ds = dataset<unknown, JobRun>('jobs', ws);
      const run = (i: number): { at: string; value: JobRun } => ({ at: new Date(Date.UTC(2026, 10, 1) + i * 60_000).toISOString(), value: { id: `j${i}`, command: 'verify', result: 'completed', durationMs: 1, rejections: 0 } });
      await ds.append(Array.from({ length: JOB_RUNS_MAX + 40 }, (_, i) => run(i)));
      await ds.append([{ at: '2026-12-01T10:00:00.000Z', value: { id: 'newest', command: 'verify', result: 'completed', durationMs: 1, rejections: 0 } }]);
      const before = entriesOf('jobs', ws).length;
      const report = await prune(ws, new Date('2026-12-16T00:00:00.000Z'));
      const after = entriesOf<JobRun>('jobs', ws);
      expect(before).toBe(JOB_RUNS_MAX + 41);
      expect(after).toHaveLength(JOB_RUNS_MAX);
      expect(after.some(e => e.value.id === 'j0')).toBe(false);
      expect(after.some(e => e.value.id === 'newest')).toBe(true);
      expect(report.entriesRemoved).toBe(before - after.length);
      expect((await prune(ws, new Date('2026-12-16T00:00:00.000Z'))).entriesRemoved).toBe(0);
    });
  });

  describe('retention groups', () => {
    it('reputation, quota, counts and runs follow "Konto und System"; price recommendations follow "Anzeigen"', async () => {
      await setSetting(root, 'storage.retention.account', '1m');
      await setSetting(root, 'storage.retention.ads', '1y');
      const old = new Date('2026-06-10T08:00:00.000Z');
      await recordReputation(ws, { ratingCount: 1 }, old);
      await recordQuota(ws, { buckets: [], fetched_at: old.toISOString() });
      await recordPriceSuggestion(ws, 1, { recommended: 1, min: 1, max: 2, offers: 1, for_input: 'k', fetched_at: old.toISOString() });
      await prune(ws, new Date('2026-12-16T00:00:00.000Z'));
      expect(entriesOf('reputation', ws)).toEqual([]);
      expect(entriesOf('quota', ws)).toEqual([]);
      expect(entriesOf('price-suggestions', ws)).toHaveLength(1);
    });
  });

  describe('clearing the history', () => {
    it('removes every history dataset including events and rounds, and nothing else', async () => {
      await recordReputation(ws, { ratingCount: 1 }, new Date('2026-12-16T08:00:00.000Z'));
      await recordQuota(ws, { buckets: [], fetched_at: '2026-12-16T08:00:00.000Z' });
      await recordMessageCounts(ws, { unread: 1, conversations: 1 }, new Date('2026-12-16T08:00:00.000Z'));
      await recordSync(ws, [{ id: 1, entry: { views: 1, watchlist: 0, replies: 0, state: 'active', activated_at: null, expires_at: null, title: 'A', url: null } }], new Date('2026-12-16T08:00:00.000Z'));
      await recordRepost(ws, 1, 2, new Date('2026-12-16T09:00:00.000Z'));
      await dataset('messaging-protection', ws).write({ loginGuard: { failures: 0, lastFailureAt: 0, day: '', attemptsToday: 0 }, unlimitedConversations: ['x'] });
      await clearHistory(ws);
      for (const name of ['reputation', 'quota', 'messages-counts', 'ad-stats']) expect(fs.existsSync(path.join(ws, '.data', name, 'current.json'))).toBe(false);
      expect(fs.readdirSync(path.join(ws, '.data', 'ad-stats')).filter(f => f.endsWith('.json'))).toEqual([]);
      expect(dataset('ad-rounds', ws).read()).toBeNull();
      expect(dataset('messaging-protection', ws).read()).toMatchObject({ unlimitedConversations: ['x'] });
    });

    it('marks exactly the account history datasets', () => {
      expect(REGISTRY.filter(e => e.history).map(e => e.name).sort()).toEqual(
        ['ad-rounds', 'ad-stats', 'ad-stats-events', 'jobs', 'messages-counts', 'price-suggestions', 'quota', 'reputation'],
      );
    });

    it('legacy history is never imported again after clearing: the journal says handled', async () => {
      fs.writeFileSync(path.join(ws, '.reputation-history.json'), JSON.stringify([{ date: '2026-12-10', ratingCount: 5 }]));
      fs.writeFileSync(path.join(ws, '.ad-stats.json'), JSON.stringify({ last_updated: '2026-12-16T08:00:00Z', ads: { 1: { current: { views: 3, watchlist: 0, replies: 0, state: 'active', expires_at: null, activated_at: null }, history: { '2026-12-15': { views: 2 } } } } }));
      const migrate = () => migrateAll({ botDir: root, workspaces: [ws], settings: [] });
      await migrate();
      expect(entriesOf('reputation', ws)).toHaveLength(1);
      await clearHistory(ws);
      await migrate();
      expect(entriesOf('reputation', ws)).toEqual([]);
      expect(dataset('ad-stats', ws).read()).toBeNull();
      const journal = JSON.parse(fs.readFileSync(path.join(ws, '.data', 'migration.json'), 'utf-8')).datasets;
      expect(journal.reputation).toMatchObject({ status: 'done', reason: 'Verlauf gelöscht' });
      expect(journal['ad-stats']).toMatchObject({ status: 'done', reason: 'Verlauf gelöscht' });
    });
  });
});

describe('reputationWindow', () => {
  const e = (at: string, ratingCount: number) => ({ at, value: { ratingCount } });
  it('returns the days of the range plus the latest earlier day, oldest first', () => {
    const entries = [e('2026-12-16', 4), e('2026-12-01', 1), e('2026-12-10', 3)];
    expect(reputationWindow(entries, 7, new Date('2026-12-16T12:00:00.000Z')).map(d => d.date)).toEqual(['2026-12-01', '2026-12-10', '2026-12-16']);
    expect(reputationWindow(entries, 7, new Date('2026-12-16T12:00:00.000Z')).map(d => d.ratingCount)).toEqual([1, 3, 4]);
    expect(reputationWindow([], 7, new Date())).toEqual([]);
  });
});
