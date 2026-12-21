import { protectionOn } from './protection';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import type { Job } from '@/types/bot';
import type { QueueEntry } from '@/types/publish-throttle';
import { goodsLeaf, requiredAttributesOf } from './leaf-categories';

/** The Kleinanzeigen side is faked at the ad-list fetch (what the Node request, the fallback browser and the kiosk all end in); sync-flight and live-sync are real. */
const h = vi.hoisted(() => ({
  startJob: vi.fn(),
  recordSkippedJob: vi.fn(),
  jobs: new Map<string, unknown>(),
  jobRunning: false,
  notifyQuotaStop: vi.fn(),
  notifyQuotaResume: vi.fn(),
  fetchAdStats: vi.fn(),
  snapshotCalls: 0,
  /** The quota numbers the stats file holds. */
  ka: { used: 100, limit: 100, fetchedAt: 0 },
  users: {} as Record<string, string>,
}));

vi.mock('@/lib/bot/jobs', () => ({
  startJob: h.startJob, recordSkippedJob: h.recordSkippedJob, jobs: h.jobs, withUserLabel: (j: unknown) => j, isWorkspaceJobRunning: () => h.jobRunning,
}));
vi.mock('@/lib/push/messages', () => ({
  notifyCaptchaStop: vi.fn(), notifyPublishFailedStop: vi.fn(), notifyQuotaStop: h.notifyQuotaStop, notifyQuotaResume: h.notifyQuotaResume,
}));
vi.mock('@/lib/stats/stats-fetcher', () => ({
  fetchAdStats: h.fetchAdStats,
  loadStats: () => ({ last_updated: '', ads: {}, quota: { fetched_at: new Date(h.ka.fetchedAt).toISOString() } }),
}));
vi.mock('@/lib/stats/price-suggestions', () => ({ schedulePriceSuggestions: vi.fn() }));
vi.mock('@/lib/bot/hooks', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), syncOnlineIdsFromApi: vi.fn() }));
vi.mock('../fees', () => ({ paidScheduledAds: () => [] }));
vi.mock('@/lib/ka/fee-check', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), feeStopsText: () => 'Auto' }));
vi.mock('@/lib/stats/quota', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  generalQuotaSnapshot: () => {
    h.snapshotCalls++;
    if (Date.now() - h.ka.fetchedAt > 24 * 3_600_000) return null;
    const { used, limit } = h.ka;
    return { free: Math.max(0, limit - used), percent: (used / limit) * 100, used, limit };
  },
}));
vi.mock('@/lib/yaml/users', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadUsers: () => (Object.keys(h.users).length > 0 ? { users: Object.keys(h.users).map((id) => ({ id })) } : null),
  getUserWorkspace: (id: string) => h.users[id],
}));

import { checkQuotaNow, initPublishThrottle, onPublishJobFinished, reevaluateQuota, releaseAccounts, releaseNow } from '../runtime';
import { refreshQuotaForRelease } from '../quota-brake';
import { readQueue, recordPublished, writeQueue } from '../store';
import { getAttempt } from '@/lib/stats/sync-flight';
import { MIN_SYNC_INTERVAL_MS } from '@/lib/stats/live-sync';
import { DEFERRED_RETRY_MS } from '@/lib/stats/sync-labels';

const GOODS = goodsLeaf().category;
const NOW = new Date('2026-12-13T12:00:00.000Z');
const MIN = 60_000;
const HOUR = 3_600_000;
const FULL_STOP = { reason: 'quota' as const, since: '2026-12-13T08:00:00.000Z', used: 100, limit: 100 };
let ws: string;

const writeAd = (name: string, dir = ws): string => {
  const rel = `ads/ad_${name}.yaml`;
  fs.mkdirSync(path.join(dir, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), yaml.dump({ title: name, category: GOODS, special_attributes: requiredAttributesOf(GOODS) }));
  return rel;
};

const entry = (file: string, over: Partial<QueueEntry> = {}): QueueEntry => ({
  file, kind: 'new', enqueuedAt: '2026-12-13T09:00:00.000Z', feesConfirmed: false, source: 'manual', inGeneralQuota: true, keepOld: false, ...over,
});

const setLimit = (opts: { resume?: number; perWindow?: number | null } = {}, dir = ws) => {
  fs.writeFileSync(path.join(dir, 'config.yaml'), yaml.dump({
    publish_limit: { enabled: true, per_window: opts.perWindow ?? null, window_hours: 3, scope: 'shared', resume_at_percent: opts.resume ?? 100 },
  }));
};

/** The next answer of Kleinanzeigen: the quota the stats file holds afterwards. */
const answers = (used: number) => h.fetchAdStats.mockImplementationOnce(async () => {
  Object.assign(h.ka, { used, fetchedAt: Date.now() });
  return { status: 'ok', ads: [] };
});

const stopOf = () => readQueue(ws).stop;
const startedLog = (n: number): string[] => (h.startJob.mock.calls[n]?.[5] as { log?: string[] }).log ?? [];
const skippedText = (n: number): string => h.recordSkippedJob.mock.calls[n][4] as string;

/** Every line the user could read about the account: skipped-job texts and job logs. */
const userText = (): string => [
  ...h.recordSkippedJob.mock.calls.map((c) => c[4] as string),
  ...h.startJob.mock.calls.flatMap((c) => (c[5] as { log?: string[] }).log ?? []),
].join('\n');
const noRefusalText = () => expect(userText()).not.toMatch(/abgelehnt|blockiert|Sperre|Wartezeit/i);

/** The server start: live numbers for the accounts that need them, the release on them, then the quota-stopped accounts. */
const boot = async () => {
  await initPublishThrottle();
  await vi.advanceTimersByTimeAsync(0);
};

const waitingGoods = (...names: string[]) => writeQueue(ws, { entries: names.map((n) => entry(writeAd(n))), reserved: [] });
const stopped = (file = writeAd('a')) => writeQueue(ws, { entries: [entry(file)], reserved: [], stop: FULL_STOP });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-brake-'));
  process.env.BOT_DIR = ws;
  protectionOn(ws);
  delete (globalThis as { __publishThrottle?: unknown }).__publishThrottle;
  h.startJob.mockReset().mockImplementation((command: string, workspace: string, userId: string, _by: unknown, _vis: unknown, options: object) => ({
    job_id: `j${h.startJob.mock.calls.length}`, command, workspace, user_id: userId, ...options,
  }));
  h.recordSkippedJob.mockReset();
  h.notifyQuotaStop.mockReset();
  h.notifyQuotaResume.mockReset();
  h.fetchAdStats.mockReset();
  h.jobs.clear();
  h.jobRunning = false;
  h.users = {};
  h.snapshotCalls = 0;
  Object.assign(h.ka, { used: 100, limit: 100, fetchedAt: Date.now() });
});

afterEach(async () => {
  const state = (globalThis as { __publishThrottle?: { timer?: NodeJS.Timeout; quotaTick?: NodeJS.Timeout } }).__publishThrottle;
  clearTimeout(state?.timer);
  clearInterval(state?.quotaTick);
  vi.useRealTimers();
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('refreshQuotaForRelease', () => {
  it('asks once without force and returns the fresh numbers', async () => {
    answers(40);
    const numbers = await refreshQuotaForRelease(ws);
    expect(h.fetchAdStats).toHaveBeenCalledTimes(1);
    expect(numbers).toEqual({ freeQuota: 60, quotaPercent: 40, used: 40, limit: 100, checkedAt: NOW.toISOString() });
  });

  it('a busy browser with stale cached numbers gives nulls, never a made-up value', async () => {
    h.jobRunning = true;
    h.ka.fetchedAt = Date.now() - 25 * HOUR;
    await expect(refreshQuotaForRelease(ws)).resolves.toEqual({ freeQuota: null, quotaPercent: null, used: null, limit: null });
    expect(h.fetchAdStats).not.toHaveBeenCalled();
  });
});

/** Every row of the contention matrix, seen from the account: stop state, pushes, the job log and the texts the user reads. */
describe('contention matrix: the quota brake on every request path state', () => {
  it('idle, Node answers 200 with a full quota: one request, stop with its numbers, one push, the skipped-job line', async () => {
    await waitingGoods('a', 'b');
    answers(100);
    await boot();
    expect(h.fetchAdStats).toHaveBeenCalledTimes(1);
    expect(stopOf()).toMatchObject({ reason: 'quota', used: 100, limit: 100 });
    expect(h.notifyQuotaStop).toHaveBeenCalledTimes(1);
    expect(h.notifyQuotaStop).toHaveBeenCalledWith(ws, 100, 100);
    expect(skippedText(0)).toBe('[Kontingent] Übersprungen – 100 von 100, weiter sobald ein Platz frei ist');
    expect(h.startJob).not.toHaveBeenCalled();
    noRefusalText();
  });

  it('idle, Node answers 200 with free slots: the ads start on the fresh numbers, no stop, no push, no Kontingent line', async () => {
    await waitingGoods('a', 'b');
    answers(60);
    await boot();
    expect(stopOf()).toBeUndefined();
    expect(h.startJob).toHaveBeenCalledTimes(1);
    expect(h.notifyQuotaStop).not.toHaveBeenCalled();
    expect(userText()).not.toContain('[Kontingent]');
  });

  it('Node 403, the fallback browser serves it: an ok answer, the session state stays clean and the ads start', async () => {
    await waitingGoods('a');
    answers(70);
    await boot();
    expect(getAttempt(ws)).toMatchObject({ status: 'ok', backoffUntil: 0 });
    expect(stopOf()).toBeUndefined();
    expect(h.startJob).toHaveBeenCalledTimes(1);
    noRefusalText();
  });

  it('a bot job runs: nothing is asked, a busy browser sets no stop and keeps one without a push or refusal text', async () => {
    h.jobRunning = true;
    await waitingGoods('a');
    await checkQuotaNow(ws);
    expect(h.fetchAdStats).not.toHaveBeenCalled();
    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaStop).not.toHaveBeenCalled();
    expect(h.recordSkippedJob).not.toHaveBeenCalled();

    await stopped();
    await checkQuotaNow(ws);
    expect(stopOf()).toMatchObject({ reason: 'quota' });
    expect(h.notifyQuotaResume).not.toHaveBeenCalled();
    expect(h.startJob).not.toHaveBeenCalled();
    expect(getAttempt(ws)).toBeUndefined();
    noRefusalText();
  });

  it('a bot job runs and the cached numbers are stale: unknown numbers neither set nor lift anything', async () => {
    h.jobRunning = true;
    h.ka.fetchedAt = Date.now() - 25 * HOUR;
    await waitingGoods('a');
    await boot();
    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaStop).not.toHaveBeenCalled();
    await stopped();
    await checkQuotaNow(ws);
    expect(stopOf()).toMatchObject({ reason: 'quota' });
    expect(h.notifyQuotaResume).not.toHaveBeenCalled();
  });

  it.each([
    ['post-job sync, queue slot still held', 'the slot is released'],
    ['VNC kiosk starting or ready without a www tab', 'the kiosk closes'],
  ])('%s: the stop stays, no push, no backoff or refusal text; the retry after %s lifts it with one push and the log line', async () => {
    await stopped();
    h.fetchAdStats.mockResolvedValueOnce({ status: 'deferred' });
    await checkQuotaNow(ws);
    expect(stopOf()).toMatchObject({ reason: 'quota' });
    expect(h.notifyQuotaResume).not.toHaveBeenCalled();
    expect(getAttempt(ws)).toMatchObject({ status: 'deferred', backoffUntil: 0 });
    noRefusalText();

    vi.advanceTimersByTime(DEFERRED_RETRY_MS + 1000);
    answers(60);
    await checkQuotaNow(ws);
    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaResume).toHaveBeenCalledTimes(1);
    expect(h.notifyQuotaResume).toHaveBeenCalledWith(ws, 60, 100);
    expect(startedLog(0)).toContain('[Kontingent] 60 von 100 – fortgesetzt');
  });

  it('VNC kiosk left running with no client: the server-side close ends the wait, the next six-hour tick (no client request) lifts the stop', async () => {
    await stopped();
    h.fetchAdStats.mockResolvedValueOnce({ status: 'deferred' });
    await boot();
    expect(stopOf()).toMatchObject({ reason: 'quota' });
    expect(h.fetchAdStats).toHaveBeenCalledTimes(1);

    answers(60);
    await vi.advanceTimersByTimeAsync(6 * HOUR);
    expect(h.fetchAdStats).toHaveBeenCalledTimes(2);
    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaResume).toHaveBeenCalledTimes(1);
    expect(h.startJob).toHaveBeenCalledTimes(1);
  });

  it('a throttled or failed fallback is a real refusal: it only keeps the cached numbers, the stop stays, nothing is pushed or shown as a refusal', async () => {
    await stopped();
    h.fetchAdStats.mockResolvedValueOnce({ status: 'blocked' });
    await checkQuotaNow(ws);
    expect(getAttempt(ws)).toMatchObject({ status: 'blocked' });
    expect(getAttempt(ws)!.backoffUntil).toBeGreaterThan(Date.now());
    expect(stopOf()).toMatchObject({ reason: 'quota' });
    expect(h.notifyQuotaResume).not.toHaveBeenCalled();
    expect(h.startJob).not.toHaveBeenCalled();
    noRefusalText();
  });

  it('403 without Retry-After: the first backoff step (5 min) holds the next background request; the stop stays meanwhile and lifts after it', async () => {
    await stopped();
    h.fetchAdStats.mockResolvedValueOnce({ status: 'blocked' });
    await checkQuotaNow(ws);
    vi.advanceTimersByTime(4 * MIN);
    await checkQuotaNow(ws);
    expect(h.fetchAdStats).toHaveBeenCalledTimes(1);
    expect(stopOf()).toMatchObject({ reason: 'quota' });

    vi.advanceTimersByTime(2 * MIN + MIN_SYNC_INTERVAL_MS);
    answers(20);
    await checkQuotaNow(ws);
    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaResume).toHaveBeenCalledTimes(1);
    noRefusalText();
  });

  it('429 with Retry-After: the longer wait wins; only the explicit user check (force) asks sooner and lifts the stop', async () => {
    await stopped();
    h.fetchAdStats.mockResolvedValueOnce({ status: 'blocked', retryAfterMs: 2 * HOUR });
    await checkQuotaNow(ws);
    vi.advanceTimersByTime(30 * MIN + MIN_SYNC_INTERVAL_MS);
    await checkQuotaNow(ws);
    expect(h.fetchAdStats).toHaveBeenCalledTimes(1);
    expect(stopOf()).toMatchObject({ reason: 'quota' });

    answers(10);
    await checkQuotaNow(ws, { force: true });
    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaResume).toHaveBeenCalledWith(ws, 10, 100);
    noRefusalText();
  });

  it('the error clears: the next success resets the refusal state, lifts the stop and starts the ads', async () => {
    await stopped();
    h.fetchAdStats.mockResolvedValueOnce({ status: 'blocked' });
    await checkQuotaNow(ws);
    vi.advanceTimersByTime(6 * MIN + MIN_SYNC_INTERVAL_MS);
    answers(30);
    await checkQuotaNow(ws);
    expect(getAttempt(ws)).toMatchObject({ status: 'ok', backoffUntil: 0 });
    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaResume).toHaveBeenCalledTimes(1);
    expect(h.startJob).toHaveBeenCalledTimes(1);
    expect(startedLog(0)).toContain('[Kontingent] 30 von 100 – fortgesetzt');
  });
});

describe('live numbers before a timer-driven batch', () => {
  it('the timer refreshes the accounts with general-quota ads waiting before it releases', async () => {
    setLimit({ perWindow: 5 });
    await recordPublished({ at: new Date(NOW.getTime() - 150 * MIN).toISOString(), workspace: ws, count: 5 });
    await waitingGoods('a');
    answers(10);
    await boot();
    expect(h.fetchAdStats).toHaveBeenCalledTimes(1);
    expect(h.startJob).not.toHaveBeenCalled();

    answers(10);
    await vi.advanceTimersByTimeAsync(31 * MIN);
    expect(h.fetchAdStats).toHaveBeenCalledTimes(2);
    expect(h.startJob).toHaveBeenCalledTimes(1);
  });

  it('a timer-driven batch does not start on cached free numbers when the live ones are full', async () => {
    setLimit({ perWindow: 5 });
    await recordPublished({ at: new Date(NOW.getTime() - 150 * MIN).toISOString(), workspace: ws, count: 5 });
    h.ka.used = 10;
    await waitingGoods('a');
    answers(10);
    await boot();
    answers(100);
    await vi.advanceTimersByTimeAsync(31 * MIN);
    expect(h.startJob).not.toHaveBeenCalled();
    expect(stopOf()).toMatchObject({ reason: 'quota', used: 100 });
  });

  it('asks nothing for an account a failed or higher stop holds, nor one without general-quota ads', async () => {
    await writeQueue(ws, { entries: [entry(writeAd('a'))], reserved: [], stop: { reason: 'failed', since: NOW.toISOString() } });
    await boot();
    expect(h.fetchAdStats).not.toHaveBeenCalled();
    await writeQueue(ws, { entries: [entry(writeAd('b'), { inGeneralQuota: false })], reserved: [] });
    await releaseNow('timer');
    expect(h.fetchAdStats).not.toHaveBeenCalled();
  });
});

describe('setting the quota stop', () => {
  it('stops an account with general-quota ads waiting on a full quota: stop numbers, one push, one log line', async () => {
    await waitingGoods('a', 'b');

    await releaseNow('timer');
    await releaseNow('timer');

    expect(stopOf()).toMatchObject({ reason: 'quota', used: 100, limit: 100 });
    expect(h.notifyQuotaStop).toHaveBeenCalledTimes(1);
    expect(h.startJob).not.toHaveBeenCalled();
    expect(h.recordSkippedJob).toHaveBeenCalledTimes(1);
    expect(skippedText(0)).toBe('[Kontingent] Übersprungen – 100 von 100, weiter sobald ein Platz frei ist');
  });

  it('names the resume threshold in the log line when it is below 100', async () => {
    setLimit({ resume: 80 });
    await waitingGoods('a');
    await releaseNow('timer');
    expect(skippedText(0)).toBe('[Kontingent] Übersprungen – 100 von 100, weiter ab ≤ 80 %');
  });

  it('puts the line into the log of a job that still starts for ads outside the general quota', async () => {
    await writeQueue(ws, { entries: [entry(writeAd('a')), entry(writeAd('b'), { inGeneralQuota: false })], reserved: [] });
    await releaseNow('timer');
    expect(startedLog(0)).toContain('[Kontingent] Übersprungen – 100 von 100, weiter sobald ein Platz frei ist');
    expect(h.startJob).toHaveBeenCalledTimes(1);
    expect(h.recordSkippedJob).not.toHaveBeenCalled();
  });

  it('an account another account\'s request releases gets its own log line; the caller\'s own account is left to the caller', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-brake-other-'));
    h.users = { u2: other };
    try {
      await waitingGoods('a');
      await writeQueue(other, { entries: [entry(writeAd('b', other))], reserved: [] });
      await releaseAccounts({ caller: { workspace: other, userId: 'u2', options: {} } });
      expect(stopOf()).toMatchObject({ reason: 'quota' });
      expect(readQueue(other).stop).toMatchObject({ reason: 'quota' });
      expect(h.notifyQuotaStop).toHaveBeenCalledTimes(2);
      expect(h.recordSkippedJob).toHaveBeenCalledTimes(1);
      expect(h.recordSkippedJob.mock.calls[0][1]).toBe(ws);
      expect(skippedText(0)).toContain('[Kontingent] Übersprungen – 100 von 100');
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it('sets no stop while the account\'s own batch holds reservations (the numbers already count its ads)', async () => {
    await writeQueue(ws, { entries: [entry(writeAd('a'))], reserved: [writeAd('r')] });
    await releaseNow('timer');
    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaStop).not.toHaveBeenCalled();
  });

  it('ignores a queue whose ads are all outside the general quota', async () => {
    await writeQueue(ws, { entries: [entry(writeAd('a'), { inGeneralQuota: false })], reserved: [] });
    await releaseNow('timer');
    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaStop).not.toHaveBeenCalled();
  });

  it('never sets a stop on unknown (stale) numbers', async () => {
    h.ka.fetchedAt = Date.now() - 25 * HOUR;
    await waitingGoods('a');
    await releaseNow('timer');
    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaStop).not.toHaveBeenCalled();
  });

  it('does not replace a higher-ranked stop, sends no quota push and takes no second snapshot for it', async () => {
    await writeQueue(ws, { entries: [entry(writeAd('a'))], reserved: [], stop: { reason: 'captcha', since: NOW.toISOString() } });
    await releaseNow('timer');
    expect(stopOf()).toMatchObject({ reason: 'captcha' });
    expect(h.notifyQuotaStop).not.toHaveBeenCalled();
    expect(h.snapshotCalls).toBe(1); // the one of the plan input
  });

  it('a stop set again drops a resume line nobody has used yet', async () => {
    setLimit({ perWindow: 5 });
    await recordPublished({ at: NOW.toISOString(), workspace: ws, count: 5 });
    const goods = writeAd('a');
    await writeQueue(ws, { entries: [entry(goods), entry(writeAd('b'), { inGeneralQuota: false })], reserved: [], stop: FULL_STOP });
    answers(50);
    await checkQuotaNow(ws);
    expect(stopOf()).toBeUndefined();
    expect(h.startJob).not.toHaveBeenCalled(); // the window is spent: the resume line waits

    h.ka.used = 100;
    setLimit({ perWindow: null });
    await releaseNow('timer');
    expect(stopOf()).toMatchObject({ reason: 'quota' });
    expect(startedLog(0)).toEqual(expect.arrayContaining([expect.stringContaining('[Kontingent] Übersprungen')]));
    expect(userText()).not.toContain('fortgesetzt');
  });
});

describe('lifting the quota stop', () => {
  it('a refresh that shows a free slot lifts it: one resume push, the log line on the next job, the ads start', async () => {
    await stopped();
    await releaseNow('timer');
    expect(stopOf()).toMatchObject({ reason: 'quota' });
    expect(h.startJob).not.toHaveBeenCalled();

    answers(90);
    await checkQuotaNow(ws);
    await checkQuotaNow(ws);

    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaResume).toHaveBeenCalledTimes(1);
    expect(h.notifyQuotaResume).toHaveBeenCalledWith(ws, 90, 100);
    expect(h.startJob).toHaveBeenCalledTimes(1);
    expect(startedLog(0)).toContain('[Kontingent] 90 von 100 – fortgesetzt');
  });

  it('holds while the used share stays above the resume threshold and lifts at it', async () => {
    setLimit({ resume: 80 });
    await stopped();
    answers(85);
    await checkQuotaNow(ws, { force: true });
    expect(stopOf()).toMatchObject({ reason: 'quota' });
    expect(h.notifyQuotaResume).not.toHaveBeenCalled();

    answers(80);
    await checkQuotaNow(ws, { force: true });
    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaResume).toHaveBeenCalledWith(ws, 80, 100);
  });

  it('a refresh that still shows a full quota keeps it and pushes nothing', async () => {
    await stopped();
    answers(100);
    await checkQuotaNow(ws);
    expect(stopOf()).toMatchObject({ reason: 'quota' });
    expect(h.notifyQuotaResume).not.toHaveBeenCalled();
  });

  it('does not lift another kind of stop', async () => {
    await writeQueue(ws, { entries: [entry(writeAd('a'))], reserved: [], stop: { reason: 'captcha', since: NOW.toISOString() } });
    answers(10);
    await checkQuotaNow(ws);
    expect(stopOf()).toMatchObject({ reason: 'captcha' });
    expect(h.notifyQuotaResume).not.toHaveBeenCalled();
  });

  it('after a finished job the stop is re-checked with fresh numbers', async () => {
    const file = writeAd('a');
    await writeQueue(ws, { entries: [entry(writeAd('b'))], reserved: [file], stop: FULL_STOP });
    answers(60);

    await onPublishJobFinished({ job_id: 'j-done', command: 'publish --ads=all', status: 'completed', started_at: '2026-12-13T10:00:00.000Z', output: '', user_id: 'u1', workspace: ws, files: [file] } as Job);
    await vi.waitFor(() => expect(h.notifyQuotaResume).toHaveBeenCalledWith(ws, 60, 100));
    expect(stopOf()).toBeUndefined();
  });

  it('numbers another path just synced (open app, „Aktualisieren“, the scheduler\'s skip sync) lift it at once and start the ads', async () => {
    await stopped();
    h.ka.used = 40;
    await reevaluateQuota(ws);
    expect(stopOf()).toBeUndefined();
    expect(h.notifyQuotaResume).toHaveBeenCalledWith(ws, 40, 100);
    expect(startedLog(0)).toContain('[Kontingent] 40 von 100 – fortgesetzt');
  });

  it('re-evaluating a full quota changes nothing, and an account without a quota stop is left alone', async () => {
    await stopped();
    await reevaluateQuota(ws);
    expect(stopOf()).toMatchObject({ reason: 'quota' });
    expect(h.notifyQuotaResume).not.toHaveBeenCalled();

    await writeQueue(ws, { entries: [], reserved: [], stop: { reason: 'captcha', since: NOW.toISOString() } });
    h.ka.used = 10;
    await reevaluateQuota(ws);
    expect(stopOf()).toMatchObject({ reason: 'captcha' });
  });
});

describe('the six-hour tick', () => {
  it('refreshes only the accounts a quota stop holds, once per six hours, and lifts what the numbers free', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-brake-other-'));
    h.users = { u2: other };
    try {
      await stopped();
      await writeQueue(other, { entries: [entry(writeAd('b', other))], reserved: [], stop: { reason: 'failed', since: '2026-12-13T08:00:00.000Z' } });
      h.fetchAdStats.mockResolvedValueOnce({ status: 'deferred' });
      await boot();
      expect(h.fetchAdStats).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(6 * HOUR - 1000);
      expect(h.fetchAdStats).toHaveBeenCalledTimes(1);

      answers(70);
      await vi.advanceTimersByTimeAsync(2000);
      expect(h.fetchAdStats).toHaveBeenCalledTimes(2);
      expect(h.fetchAdStats.mock.calls.every((c) => c[0] === ws)).toBe(true);
      expect(stopOf()).toBeUndefined();
      expect(h.notifyQuotaResume).toHaveBeenCalledTimes(1);

      // Nothing is quota-stopped any more: the next tick asks nobody.
      await vi.advanceTimersByTimeAsync(6 * HOUR);
      expect(h.fetchAdStats).toHaveBeenCalledTimes(2);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it('is one interval for the process, however often the server initialises', async () => {
    await initPublishThrottle();
    const first = (globalThis as { __publishThrottle?: { quotaTick?: NodeJS.Timeout } }).__publishThrottle?.quotaTick;
    await initPublishThrottle();
    expect(first).toBeDefined();
    expect((globalThis as { __publishThrottle?: { quotaTick?: NodeJS.Timeout } }).__publishThrottle?.quotaTick).toBe(first);
  });
});
