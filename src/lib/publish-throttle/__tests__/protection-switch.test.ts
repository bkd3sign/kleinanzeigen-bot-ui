import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import type { Job } from '@/types/bot';
import type { QueueEntry } from '@/types/publish-throttle';
import { goodsLeaf, requiredAttributesOf } from './leaf-categories';
import { protectionOn } from './protection';

const h = vi.hoisted(() => ({
  startJob: vi.fn(),
  recordSkippedJob: vi.fn(),
  jobs: new Map<string, unknown>(),
  notifyCaptchaStop: vi.fn(),
  notifyPublishFailedStop: vi.fn(),
  notifyQuotaStop: vi.fn(),
  /** The quota numbers of the general quota. */
  ka: { used: 0, limit: 100 },
  users: {} as Record<string, string>,
}));

vi.mock('@/lib/bot/jobs', () => ({ startJob: h.startJob, recordSkippedJob: h.recordSkippedJob, jobs: h.jobs, withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/push/messages', () => ({
  notifyCaptchaStop: h.notifyCaptchaStop, notifyPublishFailedStop: h.notifyPublishFailedStop, notifyQuotaStop: h.notifyQuotaStop, notifyQuotaResume: vi.fn(),
}));
vi.mock('../fees', () => ({ paidScheduledAds: () => [] }));
vi.mock('../quota-brake', () => ({ refreshQuotaForRelease: vi.fn(async () => ({ freeQuota: null, quotaPercent: null, used: null, limit: null })) }));
vi.mock('@/lib/ka/fee-check', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), feeStopsText: () => 'Auto' }));
vi.mock('@/lib/stats/quota', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  generalQuotaSnapshot: () => ({ free: Math.max(0, h.ka.limit - h.ka.used), percent: (h.ka.used / h.ka.limit) * 100, used: h.ka.used, limit: h.ka.limit }),
}));
vi.mock('@/lib/yaml/users', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadUsers: () => (Object.keys(h.users).length > 0 ? { users: Object.keys(h.users).map((id) => ({ id })) } : null),
  getUserWorkspace: (id: string) => h.users[id],
}));

import { freeWaitingMfaReservations, initPublishThrottle, onPublishJobFinished, pauseAllQueues, releaseNow, resumeAccount, resumeAccountAsAdmin } from '../runtime';
import { restartPublishAfterMfa, submitPublish } from '../enqueue';
import { previewQueue } from '../preview';
import { readQueue, recordPublished, writeQueue } from '../store';

const GOODS = goodsLeaf().category;
const NOW = new Date('2026-12-13T12:00:00.000Z');
const HOUR = 3_600_000;
const STARTED = '2026-12-13T10:00:00.000Z';
const UNPUBLISHED = { updated_on: '2020-01-01T00:00:00.000Z' };
let ws: string;

const writeAd = (name: string, fields: Record<string, unknown> = {}, dir = ws): string => {
  const rel = `ads/ad_${name}.yaml`;
  fs.mkdirSync(path.join(dir, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), yaml.dump({ title: name, category: GOODS, special_attributes: requiredAttributesOf(GOODS), ...fields }));
  return rel;
};

const entry = (file: string, over: Partial<QueueEntry> = {}): QueueEntry => ({
  file, kind: 'new', enqueuedAt: '2026-12-13T09:00:00.000Z', feesConfirmed: false, source: 'manual', inGeneralQuota: true, keepOld: false, ...over,
});

const batchJob = (files: string[], over: Partial<Job> = {}): Job => ({
  job_id: `job-${Math.random()}`, command: 'publish --ads=all', status: 'failed', started_at: STARTED, output: '', user_id: 'u1', workspace: ws, files, ...over,
});

const startedFiles = (n: number): string[] => (h.startJob.mock.calls[n]?.[5] as { files: string[] }).files;
const startedLog = (n: number): string[] => (h.startJob.mock.calls[n]?.[5] as { log?: string[] }).log ?? [];
const submit = (files: string[], source: 'manual' | 'schedule' = 'manual') => submitPublish(ws, 'u1', { ads: 'new', files }, { feesConfirmed: false, source });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'protection-'));
  process.env.BOT_DIR = ws;
  delete (globalThis as { __publishThrottle?: unknown }).__publishThrottle;
  h.startJob.mockReset().mockImplementation((command: string, workspace: string, userId: string, _by: unknown, _vis: unknown, options: object) => ({
    job_id: `j${h.startJob.mock.calls.length}`, command, workspace, user_id: userId, ...options,
  }));
  h.recordSkippedJob.mockReset();
  h.notifyCaptchaStop.mockReset();
  h.notifyPublishFailedStop.mockReset();
  h.notifyQuotaStop.mockReset();
  h.jobs.clear();
  h.users = {};
  Object.assign(h.ka, { used: 0, limit: 100 });
});

afterEach(async () => {
  const state = (globalThis as { __publishThrottle?: { timer?: NodeJS.Timeout; captchaTimers?: Map<string, { timer: NodeJS.Timeout }> } }).__publishThrottle;
  clearTimeout(state?.timer);
  state?.captchaTimers?.forEach((t) => clearTimeout(t.timer));
  vi.useRealTimers();
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
});

// Every row runs with the switch on and off: on, the brake fires; off, it must not, and nothing else changes.
describe.each([{ on: true }, { on: false }])('the protection switch is $on', ({ on }) => {
  let other: string;
  beforeEach(async () => {
    other = fs.mkdtempSync(path.join(os.tmpdir(), 'protection-other-'));
    protectionOn(ws, { enabled: on, per_window: 5, scope: 'shared', captcha_resume_hours: 0 });
  });
  afterEach(() => fs.rmSync(other, { recursive: true, force: true }));

  const ads = (n: number, fields: Record<string, unknown> = {}) => Array.from({ length: n }, (_, i) => writeAd(`a${i}`, fields));

  it('the time window', async () => {
    await recordPublished({ at: '2026-12-13T11:50:00.000Z', workspace: ws, count: 5 });
    const result = await submit(ads(7));
    expect(result.startedJobs.length).toBe(on ? 0 : 1);
    if (!on) expect(startedFiles(0)).toHaveLength(7);
    expect(result.queued).toBe(on ? 7 : 0);
  });

  it('the quota brake', async () => {
    h.ka.used = 100;
    await submit(ads(2));
    expect(h.startJob).toHaveBeenCalledTimes(on ? 0 : 1);
    expect(readQueue(ws).stop?.reason).toBe(on ? 'quota' : undefined);
    expect(h.notifyQuotaStop).toHaveBeenCalledTimes(on ? 1 : 0);
  });

  it.each(['captcha', 'failed', 'cancelled'] as const)('a %s stop', async (reason) => {
    const files = ads(2);
    await writeQueue(ws, { entries: files.map((f) => entry(f)), reserved: [], stop: { reason, since: STARTED } });
    await releaseNow('timer');
    expect(h.startJob).toHaveBeenCalledTimes(on ? 0 : 1);
    if (!on) expect(startedFiles(0)).toEqual(files);
  });

  it('a captcha hold of another account', async () => {
    const files = ads(1);
    await writeQueue(ws, { entries: [entry(files[0])], reserved: [], captchaHold: { since: STARTED, source: other } });
    await releaseNow('timer');
    expect(h.startJob).toHaveBeenCalledTimes(on ? 0 : 1);
  });

  it('the admin pause', async () => {
    const files = ads(2);
    await pauseAllQueues();
    await submit(files);
    expect(h.startJob).toHaveBeenCalledTimes(on ? 0 : 1);
  });

  it('a captcha at the end of a job: no stop, no hold for the other accounts, no push, and the ads are not queued again', async () => {
    h.users = { owner: ws, other };
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha erkannt' }));
    expect(readQueue(ws).stop?.reason).toBe(on ? 'captcha' : undefined);
    expect(readQueue(other).captchaHold !== undefined).toBe(on);
    expect(h.notifyCaptchaStop).toHaveBeenCalledTimes(on ? 1 : 0);
    expect(readQueue(ws).reserved).toEqual([]);
    expect(readQueue(ws).entries.length).toBe(on ? 1 : 0);
  });

  it('a failed run: no backoff, no retry, and three in a row do not stop the account', async () => {
    const open = writeAd('open', UNPUBLISHED);
    const fail = async () => {
      await writeQueue(ws, { ...readQueue(ws), entries: [], reserved: [open] });
      await onPublishJobFinished(batchJob([open], { output: 'boom' }));
    };
    await fail();
    expect(readQueue(ws).entries.length).toBe(on ? 1 : 0);
    expect(readQueue(ws).failures).toBe(on ? 1 : undefined);
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect(h.startJob).toHaveBeenCalledTimes(on ? 1 : 0);
    await fail();
    await fail();
    expect(readQueue(ws).stop?.reason).toBe(on ? 'failed' : undefined);
    expect(h.notifyPublishFailedStop).toHaveBeenCalledTimes(on ? 1 : 0);
  });

  it('a login wall at the end of a job', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { status: 'login_required', output: 'Anmeldung' }));
    expect(readQueue(ws).stop?.reason).toBe(on ? 'failed' : undefined);
    expect(h.notifyPublishFailedStop).toHaveBeenCalledTimes(on ? 1 : 0);
  });

  it('a running batch holds the next one only while the protection is on', async () => {
    const running = writeAd('running');
    const fresh = writeAd('fresh');
    await writeQueue(ws, { entries: [], reserved: [running], reservedEntries: [entry(running)] });
    await submit([fresh]);
    expect(h.startJob).toHaveBeenCalledTimes(on ? 0 : 1);
  });

  it('a restart that cut a batch: queued again and started only while the protection is on', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open], reservedAt: STARTED });
    await initPublishThrottle();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.startJob).toHaveBeenCalledTimes(on ? 1 : 0);
    expect(readQueue(ws).reserved).toEqual(on ? [open] : []);
    expect(readQueue(ws).entries).toEqual([]);
  });

  it('an MFA restart of a stopped account', async () => {
    const a = writeAd('a', UNPUBLISHED);
    // On the job keeps its reservation while it waits for the code; off it was freed when the wait began.
    await writeQueue(ws, { entries: [], reserved: on ? [a] : [], reservedEntries: on ? [entry(a)] : [], stop: { reason: 'captcha', since: STARTED } });
    const result = await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=all', files: [a], started_at: STARTED, reservation_released: !on });
    expect(result.started !== undefined).toBe(!on);
  });

  it('what waits and what stops: the preview shows nothing while off', async () => {
    const files = ads(2);
    await writeQueue(ws, { entries: files.map((f) => entry(f)), reserved: [], stop: { reason: 'captcha', since: STARTED }, adminPaused: { since: STARTED } });
    const preview = previewQueue(ws);
    expect(preview.waiting).toBe(on ? 2 : 0);
    expect(preview.stop !== undefined).toBe(on);
    expect(preview.adminPaused !== undefined).toBe(on);
    expect(preview.waitReason).toBe(on ? 'captcha' : undefined);
  });

  it('incomplete, outdated and orphaned ads: turned away while on, sent along while off', async () => {
    const stale = writeAd('stale', { category: '161/173', special_attributes: {} });
    const good = writeAd('good');
    const result = await submit([stale, good]);
    expect(result.rejected).toEqual(on ? [{ file: stale, reason: 'outdated' }] : []);
    expect([...startedFiles(0)].sort()).toEqual(on ? [good] : [stale, good].sort());
  });
});

describe('the protection off: the old job behavior', () => {
  beforeEach(() => protectionOn(ws, { enabled: false }));

  it('entering the MFA wait frees the reservation; a new publish of the same ads starts a new job (no „already queued“, no skip record); with the switch on the reservation stays', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { status: 'mfa_required', mfa_required: true }));
    expect(readQueue(ws).reserved).toEqual([]);
    const again = await submit([open]);
    expect(again.alreadyQueued).toBe(0);
    expect(startedFiles(0)).toEqual([open]);
    expect(h.recordSkippedJob).not.toHaveBeenCalled();
    expect((await submit([open], 'schedule')).alreadyQueued).toBe(1);

    protectionOn(ws);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { status: 'mfa_required', mfa_required: true }));
    expect(readQueue(ws).reserved).toEqual([open]);
  });

  it('a late code restarts only the unpublished files no other batch has reserved, and the watchdog never drops the job; switching on abandons it', async () => {
    const a = writeAd('a', UNPUBLISHED);
    const b = writeAd('b', UNPUBLISHED);
    const done = writeAd('done', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' });
    await writeQueue(ws, { entries: [], reserved: [a, b, done] });
    const waiting = batchJob([a, b, done], { status: 'mfa_required', mfa_required: true });
    await onPublishJobFinished(waiting);
    await submit([a]);
    expect(startedFiles(0)).toEqual([a]);
    await vi.advanceTimersByTimeAsync(2 * HOUR);
    expect(waiting.mfa_required).toBe(true);

    h.startJob.mockClear();
    const result = await restartPublishAfterMfa(ws, 'u1', waiting);
    expect(result.started).toBeDefined();
    expect(startedFiles(0)).toEqual([b]);

    protectionOn(ws);
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(waiting.mfa_required).toBe(false);
  });

  it('off then on: a code that arrives after the flip still skips the files another job now holds (no double publish)', async () => {
    const x = writeAd('x', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [x] });
    const waiting = batchJob([x], { status: 'mfa_required', mfa_required: true });
    await onPublishJobFinished(waiting);
    expect(waiting.reservation_released).toBe(true);
    await submit([x]);
    protectionOn(ws);
    h.startJob.mockClear();
    const result = await restartPublishAfterMfa(ws, 'u1', waiting);
    expect(result).toEqual({ requeued: 0, heldElsewhere: true });
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('off then on: a late code does not bypass a captcha stop, an admin pause or the window; unheld it goes through the normal release', async () => {
    const x = writeAd('x', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [x] });
    const waiting = batchJob([x], { status: 'mfa_required', mfa_required: true });
    await onPublishJobFinished(waiting);
    protectionOn(ws, { per_window: 5 });

    await writeQueue(ws, { ...readQueue(ws), stop: { reason: 'captcha', since: STARTED } });
    h.startJob.mockClear();
    expect(await restartPublishAfterMfa(ws, 'u1', waiting)).toEqual({ requeued: 1, waitReason: 'captcha' });
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual([x]);
    expect(h.startJob).not.toHaveBeenCalled();

    await writeQueue(ws, { entries: [], reserved: [], adminPaused: { since: STARTED } });
    expect((await restartPublishAfterMfa(ws, 'u1', waiting)).started).toBeUndefined();
    expect(h.startJob).not.toHaveBeenCalled();

    await writeQueue(ws, { entries: [], reserved: [] });
    await recordPublished({ at: new Date(NOW.getTime() - 60_000).toISOString(), workspace: ws, count: 5 });
    expect(await restartPublishAfterMfa(ws, 'u1', waiting)).toEqual({ requeued: 1, waitReason: 'limit', nextStartAt: expect.any(String) });
    expect(h.startJob).not.toHaveBeenCalled();

    await writeQueue(ws, { entries: [], reserved: [] });
    protectionOn(ws);
    const open = await restartPublishAfterMfa(ws, 'u1', waiting);
    expect(open.started).toBeDefined();
    expect(startedFiles(0)).toEqual([x]);
  });

  it('freeWaitingMfaReservations frees every waiting MFA publish job at once and marks it; other jobs stay', async () => {
    protectionOn(ws);
    const x = writeAd('x', UNPUBLISHED);
    const y = writeAd('y', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [x, y] });
    const waiting = batchJob([x], { status: 'mfa_required', mfa_required: true });
    const running = batchJob([y], { status: 'running' });
    h.jobs.set('w', waiting);
    h.jobs.set('r', running);
    await onPublishJobFinished(waiting);
    expect(readQueue(ws).reserved).toEqual([x, y]);
    await freeWaitingMfaReservations();
    expect(waiting.reservation_released).toBe(true);
    expect(readQueue(ws).reserved).toEqual([y]);
    expect(running.reservation_released).toBeUndefined();
  });

  it('on then off: the reservation taken while on is freed at the next watchdog tick and the late code restarts the files', async () => {
    protectionOn(ws);
    const x = writeAd('x', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [x] });
    const waiting = batchJob([x], { status: 'mfa_required', mfa_required: true });
    await onPublishJobFinished(waiting);
    expect(waiting.reservation_released).toBeUndefined();
    expect(readQueue(ws).reserved).toEqual([x]);
    protectionOn(ws, { enabled: false });
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(waiting.reservation_released).toBe(true);
    expect(readQueue(ws).reserved).toEqual([]);
    expect((await restartPublishAfterMfa(ws, 'u1', waiting)).started).toBeDefined();
  });

  it('cancelling the waiting job does not free or requeue what another job holds now', async () => {
    const x = writeAd('x', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [x] });
    const waiting = batchJob([x], { status: 'mfa_required', mfa_required: true });
    await onPublishJobFinished(waiting);
    await submit([x]);
    expect(readQueue(ws).reserved).toEqual([x]);
    await onPublishJobFinished({ ...waiting, status: 'failed', exit_code: -1, mfa_required: false });
    expect(readQueue(ws).reserved).toEqual([x]);
    expect(readQueue(ws).entries).toEqual([]);
  });

  it('the caller\'s own batch counts against the cap of waiting jobs (the error reaches the caller); with the switch on it does not', async () => {
    h.startJob.mockImplementation((_c: string, _w: string, _u: string, _b: unknown, _v: unknown, options: { exemptFromCap?: boolean }) => {
      if (!options.exemptFromCap) throw new Error('429');
      return { job_id: 'x' };
    });
    await expect(submit([writeAd('a')])).rejects.toThrow('429');
    protectionOn(ws);
    await expect(submit([writeAd('b')])).resolves.toBeDefined();
  });
});

describe('the captcha push names the automatic resume', () => {
  const timeOf = (call: unknown[]) => (call[2] as (workspace: string) => string | undefined)(ws);

  it('hands the push the end of the pause, nothing for a final stop or without a cooldown', async () => {
    protectionOn(ws, { captcha_resume_hours: 6 });
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha erkannt' }));
    expect(timeOf(h.notifyCaptchaStop.mock.calls[0])).toBe(new Date(NOW.getTime() + 6 * HOUR).toISOString());

    h.notifyCaptchaStop.mockClear();
    await writeQueue(ws, { entries: [], reserved: [open], captchaAutoResumed: true });
    await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha erkannt' }));
    expect(timeOf(h.notifyCaptchaStop.mock.calls[0])).toBeUndefined();

    h.notifyCaptchaStop.mockClear();
    protectionOn(ws, { captcha_resume_hours: 0 });
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha erkannt' }));
    expect(timeOf(h.notifyCaptchaStop.mock.calls[0])).toBeUndefined();
  });
});

describe('the captcha cooldown', () => {
  const captchaAt = async (files: string[] = [writeAd('open', UNPUBLISHED)]) => {
    await writeQueue(ws, { ...readQueue(ws), entries: [], reserved: files });
    await onPublishJobFinished(batchJob(files, { output: '[INFO]  # Captcha erkannt' }));
    return files;
  };
  const LINE = '[Limit] Captcha-Pause abgelaufen – Warteschlange läuft weiter';

  beforeEach(() => protectionOn(ws, { captcha_resume_hours: 6 }));

  it('lifts the stop once after the cooldown and releases the unpublished ads with the log line', async () => {
    const [open] = await captchaAt();
    expect(readQueue(ws).stop).toMatchObject({ reason: 'captcha' });
    expect(previewQueue(ws).autoResumeAt).toBe(new Date(NOW.getTime() + 6 * HOUR).toISOString());
    await vi.advanceTimersByTimeAsync(6 * HOUR - 60_000);
    expect(h.startJob).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(readQueue(ws)).toMatchObject({ captchaAutoResumed: true, reserved: [open] });
    expect(readQueue(ws).stop).toBeUndefined();
    expect(startedFiles(0)).toEqual([open]);
    expect(startedLog(0)).toContain(LINE);
    expect(previewQueue(ws).autoResumeAt).toBeUndefined();
  });

  it('respects the window after the cooldown: the stop is lifted, the ads wait for their slot', async () => {
    protectionOn(ws, { captcha_resume_hours: 6, per_window: 5 });
    await captchaAt();
    await recordPublished({ at: new Date(NOW.getTime() + 5 * HOUR).toISOString(), workspace: ws, count: 5 });
    await vi.advanceTimersByTimeAsync(6 * HOUR + 1000);
    expect(readQueue(ws).stop).toBeUndefined();
    expect(h.startJob).not.toHaveBeenCalled();
    expect(readQueue(ws).entries).toHaveLength(1);
  });

  it('a second captcha after the automatic resume stops for good, with a push, and no timer follows', async () => {
    await captchaAt();
    await vi.advanceTimersByTimeAsync(6 * HOUR + 1000);
    expect(h.startJob).toHaveBeenCalledTimes(1);
    const [open] = startedFiles(0);
    h.notifyCaptchaStop.mockClear();

    await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha erkannt' }));
    expect(readQueue(ws).stop).toMatchObject({ reason: 'captcha', final: true });
    expect(h.notifyCaptchaStop).toHaveBeenCalledTimes(1);
    expect(previewQueue(ws).autoResumeAt).toBeUndefined();
    await vi.advanceTimersByTimeAsync(48 * HOUR);
    expect(h.startJob).toHaveBeenCalledTimes(1);
    expect(readQueue(ws).stop).toMatchObject({ reason: 'captcha' });
  });

  it('the user\'s resume and the admin\'s resume reset the one-shot', async () => {
    for (const resume of [resumeAccount, resumeAccountAsAdmin]) {
      h.startJob.mockClear();
      const open = writeAd('open', UNPUBLISHED);
      await writeQueue(ws, { entries: [], reserved: [open], captchaAutoResumed: true });
      await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha erkannt' }));
      expect(readQueue(ws).stop).toMatchObject({ final: true });

      await resume(ws);
      expect(readQueue(ws).captchaAutoResumed).toBeUndefined();
      expect(readQueue(ws).stop).toBeUndefined();
      await releaseNow('resume');
      const [started] = h.startJob.mock.calls;
      expect(started).toBeDefined();

      // The next captcha is a first one again: it pauses with a cooldown and no final mark.
      await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha erkannt' }));
      expect(readQueue(ws).stop?.final).toBeUndefined();
      expect(previewQueue(ws).autoResumeAt).toBeDefined();
      await writeQueue(ws, { entries: [], reserved: [] });
    }
  });

  it('survives a restart: the timer is armed again from the stored stop, a past end fires at once', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [entry(open)], reserved: [], stop: { reason: 'captcha', since: new Date(NOW.getTime() - 2 * HOUR).toISOString() } });
    await initPublishThrottle();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.startJob).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4 * HOUR - 60_000);
    expect(h.startJob).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(startedFiles(0)).toEqual([open]);

    // A stop whose time ran out while the server was down resumes right after the start.
    h.startJob.mockClear();
    delete (globalThis as { __publishThrottle?: unknown }).__publishThrottle;
    await writeQueue(ws, { entries: [entry(open)], reserved: [], stop: { reason: 'captcha', since: new Date(NOW.getTime() - 20 * HOUR).toISOString() } });
    await initPublishThrottle();
    await vi.advanceTimersByTimeAsync(2000);
    expect(startedFiles(0)).toEqual([open]);
  });

  it('0 hours means never: only the resume ends the stop', async () => {
    protectionOn(ws, { captcha_resume_hours: 0 });
    await captchaAt();
    expect(previewQueue(ws).autoResumeAt).toBeUndefined();
    await vi.advanceTimersByTimeAsync(72 * HOUR);
    expect(readQueue(ws).stop).toMatchObject({ reason: 'captcha' });
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('a changed setting moves or removes the timer', async () => {
    await captchaAt();
    protectionOn(ws, { captcha_resume_hours: 12 });
    await releaseNow('settings');
    await vi.advanceTimersByTimeAsync(7 * HOUR);
    expect(readQueue(ws).stop).toBeDefined();
    protectionOn(ws, { captcha_resume_hours: 0 });
    await releaseNow('settings');
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(readQueue(ws).stop).toBeDefined();
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('a stop lifted by hand before the end is not touched again', async () => {
    await captchaAt();
    await resumeAccount(ws);
    await releaseNow('resume');
    expect(h.startJob).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(7 * HOUR);
    expect(h.startJob).toHaveBeenCalledTimes(1);
    expect(readQueue(ws).captchaAutoResumed).toBeUndefined();
  });

  describe('in the shared scope', () => {
    let other: string;
    let third: string;
    beforeEach(async () => {
      other = fs.mkdtempSync(path.join(os.tmpdir(), 'protection-other-'));
      third = fs.mkdtempSync(path.join(os.tmpdir(), 'protection-third-'));
      h.users = { owner: ws, other, third };
    });
    afterEach(async () => {
      fs.rmSync(other, { recursive: true, force: true });
      fs.rmSync(third, { recursive: true, force: true });
    });

    it('each held account resumes on its own: the hold of the others ends with the same time, each is marked, none is lifted for another', async () => {
      const mine = writeAd('mine', {}, other);
      const theirs = writeAd('theirs', {}, third);
      await writeQueue(other, { entries: [entry(mine)], reserved: [] });
      await writeQueue(third, { entries: [entry(theirs)], reserved: [], stop: { reason: 'cancelled', since: STARTED } });
      await captchaAt();
      expect(readQueue(other).captchaHold).toMatchObject({ source: ws });
      expect(readQueue(third).captchaHold).toMatchObject({ source: ws });

      await vi.advanceTimersByTimeAsync(6 * HOUR + 1000);
      expect(readQueue(ws)).toMatchObject({ captchaAutoResumed: true });
      expect(readQueue(ws).stop).toBeUndefined();
      expect(readQueue(other)).toMatchObject({ captchaAutoResumed: true });
      expect(readQueue(other).captchaHold).toBeUndefined();
      expect(h.startJob.mock.calls.map((c) => c[1])).toEqual(expect.arrayContaining([ws, other]));
      // The third account's own cancelled stop is not a captcha: it stays and holds its ads.
      expect(readQueue(third).stop).toMatchObject({ reason: 'cancelled' });
      expect(readQueue(third).captchaHold).toBeUndefined();
      expect(h.startJob.mock.calls.map((c) => c[1])).not.toContain(third);
    });

    it('a hold stamped by a final captcha is final too', async () => {
      const open = writeAd('open', UNPUBLISHED);
      await writeQueue(ws, { entries: [], reserved: [open], captchaAutoResumed: true });
      await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha erkannt' }));
      expect(readQueue(other).captchaHold).toMatchObject({ source: ws, final: true });
      expect(previewQueue(other).autoResumeAt).toBeUndefined();
    });
  });
});
