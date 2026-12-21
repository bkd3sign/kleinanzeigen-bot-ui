import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import type { Job } from '@/types/bot';
import type { QueueEntry } from '@/types/publish-throttle';
import { carLeaf, goodsLeaf, requiredAttributesOf } from './leaf-categories';
import { protectionOn } from './protection';

const h = vi.hoisted(() => ({
  startJob: vi.fn(),
  recordSkippedJob: vi.fn(),
  jobs: new Map<string, unknown>(),
  notifyCaptchaStop: vi.fn(),
  notifyPublishFailedStop: vi.fn(),
  paid: vi.fn(),
  /** Other accounts: user id → workspace. */
  users: {} as Record<string, string>,
}));

vi.mock('@/lib/bot/jobs', () => ({ startJob: h.startJob, recordSkippedJob: h.recordSkippedJob, jobs: h.jobs, withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/push/messages', () => ({ notifyCaptchaStop: h.notifyCaptchaStop, notifyPublishFailedStop: h.notifyPublishFailedStop, notifyQuotaStop: vi.fn(), notifyQuotaResume: vi.fn() }));
vi.mock('../fees', () => ({ paidScheduledAds: h.paid }));
vi.mock('../quota-brake', () => ({ refreshQuotaForRelease: vi.fn(async () => ({ freeQuota: null, quotaPercent: null, used: null, limit: null })) }));
vi.mock('@/lib/ka/fee-check', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), feeStopsText: () => 'Auto' }));
vi.mock('@/lib/yaml/users', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadUsers: () => (Object.keys(h.users).length > 0 ? { users: Object.keys(h.users).map((id) => ({ id })) } : null),
  getUserWorkspace: (id: string) => h.users[id],
}));
vi.mock('../store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../store')>();
  return { ...actual, readPublishLog: vi.fn(actual.readPublishLog) };
});

import { initPublishThrottle, liftLoginStop, onPublishJobFinished, pauseAllQueues, releaseNow, resumeAccount, resumeAdminPause, startReleasedBatch } from '../runtime';
import { RESUMED_LINE } from '@/lib/bot/last-attempt';
import { restartPublishAfterMfa, submitPublish } from '../enqueue';
import { PAYMENT_STOP_LINE } from '@/lib/bot/diagnostics';
import { readPublishLog, readQueue, recordPublished, writeQueue } from '../store';
import { seedDataset } from '@/lib/store/__tests__/seed';

const GOODS = goodsLeaf().category;
const NOW = new Date('2026-12-13T12:00:00.000Z');
const STARTED = '2026-12-13T10:00:00.000Z';
const PUBLISHED = { id: 1, updated_on: '2026-12-13T10:20:00.000Z' };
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

const setLimit = (perWindow: number | null, scope: 'shared' | 'account' = 'shared', dir = ws) => {
  fs.writeFileSync(path.join(dir, 'config.yaml'), yaml.dump({ publish_limit: { enabled: true, per_window: perWindow, window_hours: 3, scope, resume_at_percent: 100 } }));
};

const batchJob = (files: string[], over: Partial<Job> = {}): Job => ({
  job_id: `job-${Math.random()}`, command: 'publish --ads=all', status: 'failed', started_at: STARTED, output: '', user_id: 'u1', workspace: ws, files, ...over,
});

const startedFiles = (n: number): string[] => (h.startJob.mock.calls[n]?.[5] as { files: string[] }).files;
const startedLog = (n: number): string[] => (h.startJob.mock.calls[n]?.[5] as { log?: string[] }).log ?? [];

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-'));
  process.env.BOT_DIR = ws;
  protectionOn(ws);
  delete (globalThis as { __publishThrottle?: unknown }).__publishThrottle;
  h.startJob.mockReset().mockImplementation((command: string, workspace: string, userId: string, _by: unknown, _vis: unknown, options: object) => ({
    job_id: `j${h.startJob.mock.calls.length}`, command, workspace, user_id: userId, ...options,
  }));
  h.jobs.clear();
  h.notifyCaptchaStop.mockReset();
  h.notifyPublishFailedStop.mockReset();
  h.recordSkippedJob.mockReset();
  h.paid.mockReset().mockReturnValue([]);
  h.users = {};
});
afterEach(async () => {
  const state = (globalThis as { __publishThrottle?: { timer?: NodeJS.Timeout; mfaTimers?: Map<string, NodeJS.Timeout> } }).__publishThrottle;
  clearTimeout(state?.timer);
  state?.mfaTimers?.forEach((t) => clearTimeout(t));
  vi.useRealTimers();
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('the timer', () => {
  it('starts the waiting ads at the next start time, with the limit line in the job log', async () => {
    setLimit(5);
    const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((n) => writeAd(n));
    await recordPublished({ at: '2026-12-13T10:20:00.000Z', workspace: ws, count: 5 });
    await writeQueue(ws, { entries: files.map((f) => entry(f)), reserved: [] });

    await releaseNow('timer');
    expect(h.startJob).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(79 * 60_000);
    expect(h.startJob).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(h.startJob).toHaveBeenCalledTimes(1);
    expect(startedFiles(0)).toEqual(files.slice(0, 5));
    expect(startedLog(0)).toEqual([expect.stringMatching(/^\[Limit\] 5 Anzeigen gestartet – 2 warten, nächster Start \d{2}:\d{2}$/)]);
    expect(readQueue(ws)).toMatchObject({ reserved: files.slice(0, 5), entries: [{ file: files[5] }, { file: files[6] }] });
  });

  it('is re-armed by every release: a settings change that lifts the limit starts the ads at once', async () => {
    setLimit(5);
    const files = ['a', 'b'].map((n) => writeAd(n));
    await recordPublished({ at: '2026-12-13T11:30:00.000Z', workspace: ws, count: 5 });
    await writeQueue(ws, { entries: files.map((f) => entry(f)), reserved: [] });
    await releaseNow('timer');
    expect(h.startJob).not.toHaveBeenCalled();

    setLimit(null);
    await releaseNow('settings');
    expect(startedFiles(0)).toEqual(files);
  });
});

describe('one batch per account', () => {
  it('starts nothing for an account whose queue still holds a running batch', async () => {
    const running = writeAd('running');
    const waiting = writeAd('waiting');
    await writeQueue(ws, { entries: [entry(waiting)], reserved: [running] });
    await releaseNow('timer');
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('holds a new publish behind the running batch and still reports how long it waits', async () => {
    setLimit(5);
    const running = writeAd('running');
    writeAd('fresh');
    await recordPublished({ at: '2026-12-13T11:00:00.000Z', workspace: ws, count: 5 });
    await writeQueue(ws, { entries: [], reserved: [running] });
    const result = await submitPublish(ws, 'u1', { ads: 'new' }, { feesConfirmed: false, source: 'manual' });
    expect(h.startJob).not.toHaveBeenCalled();
    expect(result.started).toBeUndefined();
    expect(result.nextStartAt).toBeDefined();
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual(['ads/ad_fresh.yaml']);
  });
});

describe('every account', () => {
  it('releaseNow starts the batches of all accounts, each for its own owner', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-other-'));
    try {
      h.users = { owner: ws, other };
      const mine = writeAd('mine');
      const theirs = writeAd('theirs', {}, other);
      await writeQueue(ws, { entries: [entry(mine)], reserved: [] });
      await writeQueue(other, { entries: [entry(theirs)], reserved: [] });
      await releaseNow('timer');
      expect(h.startJob.mock.calls.map((c) => [c[1], c[2]])).toEqual(expect.arrayContaining([[ws, 'owner'], [other, 'other']]));
      expect(h.startJob).toHaveBeenCalledTimes(2);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it('a submit also starts what the limits release to the other accounts', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-other-'));
    try {
      h.users = { owner: ws, other };
      const theirs = writeAd('theirs', {}, other);
      await writeQueue(other, { entries: [entry(theirs)], reserved: [] });
      writeAd('mine');
      const result = await submitPublish(ws, 'owner', { ads: 'new' }, { feesConfirmed: false, source: 'manual' });
      expect(result.startedJobs).toHaveLength(1);
      expect(h.startJob.mock.calls.map((c) => c[1]).sort()).toEqual([ws, other].sort());
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });
});

describe('the check right before a batch starts', () => {
  it('drops deleted ads silently and broken ads with a log line', async () => {
    const ok = writeAd('ok');
    const broken = writeAd('half', { category: carLeaf().category, special_attributes: {} });
    await writeQueue(ws, { entries: [entry('ads/ad_gone.yaml'), entry(broken), entry(ok)], reserved: [] });
    await releaseNow('timer');
    expect(startedFiles(0)).toEqual([ok]);
    expect(startedLog(0)).toEqual(['[Prüfung] 1 Anzeige entfernt – unvollständig']);
    expect(readQueue(ws).entries).toEqual([]);
  });

  it('starts nothing when every released ad is gone, and gives the freed budget to the rest', async () => {
    setLimit(5);
    await recordPublished({ at: '2026-12-13T11:00:00.000Z', workspace: ws, count: 4 });
    const ok = writeAd('ok');
    await writeQueue(ws, { entries: [entry('ads/ad_gone.yaml', { enqueuedAt: '2026-12-13T08:00:00.000Z' }), entry(ok)], reserved: [] });
    await releaseNow('timer');
    expect(startedFiles(0)).toEqual([ok]);
  });
});

describe('a publish batch that ended', () => {
  it('records the published ads and puts the others back at the queue front', async () => {
    setLimit(5, 'shared');
    await recordPublished({ at: '2026-12-13T11:50:00.000Z', workspace: ws, count: 5 });
    const done = writeAd('done', PUBLISHED);
    const open = writeAd('open', UNPUBLISHED);
    const later = writeAd('later');
    await writeQueue(ws, { entries: [entry(later, { enqueuedAt: '2026-12-13T11:00:00.000Z' })], reserved: [done, open] });
    await onPublishJobFinished(batchJob([done, open], { status: 'completed_with_errors' }));
    expect(readQueue(ws).reserved).toEqual([]);
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual([open, later]);
    expect(readPublishLog().map((r) => r.count)).toEqual([5, 1]);
    expect(h.notifyCaptchaStop).not.toHaveBeenCalled();
  });

  it('does not stop the queue after another failure; the ads wait out a pause before they start again', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { output: 'Failed to connect' }));
    expect(readQueue(ws).stop).toBeUndefined();
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual([open]);
    expect(h.startJob).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1000);
    expect(startedFiles(0)).toEqual([open]);
  });

  it('starts the remaining ads at once when the failed run had published some', async () => {
    const done = writeAd('done', PUBLISHED);
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [done, open] });
    await onPublishJobFinished(batchJob([done, open], { output: 'boom' }));
    expect(startedFiles(0)).toEqual([open]);
  });

  it('drops the unposted rest of a run that completed without errors instead of retrying it', async () => {
    const done = writeAd('done', PUBLISHED);
    const skipped = writeAd('skipped', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [done, skipped] });
    await onPublishJobFinished(batchJob([done, skipped], { status: 'completed' }));
    expect(readQueue(ws)).toMatchObject({ reserved: [], entries: [] });
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('is handled once per job', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    const job = batchJob([open], { output: 'boom' });
    await onPublishJobFinished(job);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(job);
    expect(readQueue(ws).reserved).toEqual([open]);
  });

  it('ignores jobs that are not publish batches', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { command: 'update --ads=all' }));
    expect(readQueue(ws).reserved).toEqual([open]);
  });
});

describe('captcha and cancel', () => {
  it('a captcha that ends the job stops the queue and pushes once to the owner and the admins', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha erkannt' }));
    expect(readQueue(ws).stop).toMatchObject({ reason: 'captcha' });
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual([open]);
    expect(h.startJob).not.toHaveBeenCalled();
    expect(h.notifyCaptchaStop).toHaveBeenCalledTimes(1);
    expect(h.notifyCaptchaStop).toHaveBeenCalledWith(ws, [], expect.any(Function));

    await writeQueue(ws, { ...readQueue(ws), entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha vorhanden' }));
    expect(h.notifyCaptchaStop).toHaveBeenCalledTimes(1);
  });

  describe('in the shared scope', () => {
    let other: string;
    let third: string;
    beforeEach(async () => {
      other = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-other-'));
      third = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-third-'));
      h.users = { owner: ws, other, third };
      setLimit(10, 'shared');
    });
    afterEach(async () => {
      fs.rmSync(other, { recursive: true, force: true });
      fs.rmSync(third, { recursive: true, force: true });
    });

    it('one captcha stamps every other account and the push names exactly the accounts that are newly held, once', async () => {
      const open = writeAd('open', UNPUBLISHED);
      const theirs = writeAd('theirs', {}, other);
      await writeQueue(ws, { entries: [], reserved: [open] });
      await writeQueue(other, { entries: [entry(theirs)], reserved: [] });
      await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha erkannt' }));
      expect(readQueue(ws).stop).toMatchObject({ reason: 'captcha' });
      expect(readQueue(ws).captchaHold).toBeUndefined();
      expect(readQueue(other).captchaHold).toMatchObject({ source: ws });
      expect(readQueue(third).captchaHold).toMatchObject({ source: ws });
      expect(h.notifyCaptchaStop).toHaveBeenCalledTimes(1);
      expect(h.notifyCaptchaStop.mock.calls[0][0]).toBe(ws);
      expect([...h.notifyCaptchaStop.mock.calls[0][1]].sort()).toEqual([other, third].sort());
      expect(h.startJob).not.toHaveBeenCalled();

      // The same stop again changes nothing and pushes nothing.
      await writeQueue(ws, { ...readQueue(ws), entries: [], reserved: [open] });
      await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha vorhanden' }));
      expect(h.notifyCaptchaStop).toHaveBeenCalledTimes(1);
    });

    it('an account that resumed is stamped and pushed again by a new captcha; an account still held is not pushed twice', async () => {
      const open = writeAd('open', UNPUBLISHED);
      const mine = writeAd('mine', UNPUBLISHED, other);
      await writeQueue(ws, { entries: [], reserved: [open] });
      await writeQueue(other, { entries: [], reserved: [mine] });
      await onPublishJobFinished(batchJob([open], { output: '[INFO]  # Captcha erkannt' }));
      await resumeAccount(other);
      expect(readQueue(other).captchaHold).toBeUndefined();
      await resumeAccount(ws);
      h.notifyCaptchaStop.mockClear();

      await writeQueue(other, { entries: [], reserved: [mine] });
      await onPublishJobFinished(batchJob([mine], { output: '[INFO]  # Captcha erkannt', workspace: other }));
      expect(readQueue(other).stop).toMatchObject({ reason: 'captcha' });
      expect(readQueue(ws).captchaHold).toMatchObject({ source: other });
      expect(h.notifyCaptchaStop).toHaveBeenCalledTimes(1);
      expect(h.notifyCaptchaStop.mock.calls[0][0]).toBe(other);
      expect(h.notifyCaptchaStop.mock.calls[0][1]).toContain(ws);
    });

    it('an MFA restart of a stamped account goes back to the queue, an unstamped one starts', async () => {
      const a = writeAd('a', UNPUBLISHED);
      await writeQueue(ws, { entries: [], reserved: [a], reservedEntries: [entry(a)], captchaHold: { since: STARTED, source: other } });
      expect((await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=all', files: [a], started_at: STARTED })).started).toBeUndefined();
      expect(readQueue(ws)).toMatchObject({ reserved: [], entries: [{ file: a }] });

      await writeQueue(ws, { entries: [], reserved: [a], reservedEntries: [entry(a)] });
      await writeQueue(other, { entries: [], reserved: [], stop: { reason: 'captcha', since: STARTED } });
      expect((await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=all', files: [a], started_at: STARTED })).started).toBeDefined();
    });
  });

  it('a captcha solved live in the browser does not stop the queue', async () => {
    const done = writeAd('done', PUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [done] });
    await onPublishJobFinished(batchJob([done], { status: 'completed', output: '[INFO]  # Captcha erkannt\n--- weiter ---\n' }));
    expect(readQueue(ws).stop).toBeUndefined();
  });

  it('a user cancel stops the queue without a push; an automatic cancel does not stop it', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { exit_code: -1, output: '--- Job automatisch abgebrochen: kein Output seit 10 Minuten ---' }));
    expect(readQueue(ws).stop).toBeUndefined();

    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { exit_code: -1, output: '--- Job abgebrochen ---' }));
    expect(readQueue(ws).stop).toMatchObject({ reason: 'cancelled' });
    expect(h.notifyCaptchaStop).not.toHaveBeenCalled();
  });
});

describe('after a restart', () => {
  it('requeues unpublished ads after restart and settles the published ones', async () => {
    setLimit(5);
    await recordPublished({ at: '2026-12-13T11:50:00.000Z', workspace: ws, count: 5 });
    const done = writeAd('done', PUBLISHED);
    const open = writeAd('open', UNPUBLISHED);
    const later = writeAd('later');
    await writeQueue(ws, { entries: [entry(later, { enqueuedAt: '2026-12-13T11:00:00.000Z' })], reserved: [done, open], reservedAt: STARTED });
    await initPublishThrottle();
    expect(readQueue(ws).reserved).toEqual([]);
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual([open, later]);
    expect(readPublishLog()).toHaveLength(2);
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('releases at once when the next start lies in the past', async () => {
    setLimit(5);
    await recordPublished({ at: '2026-12-13T08:00:00.000Z', workspace: ws, count: 5 });
    const a = writeAd('a');
    await writeQueue(ws, { entries: [entry(a)], reserved: [] });
    await initPublishThrottle();
    await vi.advanceTimersByTimeAsync(0);
    expect(startedFiles(0)).toEqual([a]);
  });

  it('leaves a batch alone whose job is still alive, and initializes only once', async () => {
    const a = writeAd('a');
    h.jobs.set('live', { job_id: 'live', workspace: ws, status: 'running' });
    await writeQueue(ws, { entries: [], reserved: [a], reservedAt: STARTED });
    await initPublishThrottle();
    expect(readQueue(ws).reserved).toEqual([a]);

    h.jobs.clear();
    await initPublishThrottle();
    expect(readQueue(ws).reserved).toEqual([a]);
  });

  it('keeps a captcha stop through the restart', async () => {
    const a = writeAd('a');
    await writeQueue(ws, { entries: [entry(a)], reserved: [], stop: { reason: 'captcha', since: STARTED } });
    await initPublishThrottle();
    await vi.advanceTimersByTimeAsync(0);
    expect(h.startJob).not.toHaveBeenCalled();
    expect(readQueue(ws).stop?.reason).toBe('captcha');
  });

  it('stamps reservedAt on write so a legacy file cannot lose the batch start time', async () => {
    const a = writeAd('a');
    await writeQueue(ws, { entries: [], reserved: [a] });
    expect(readQueue(ws).reservedAt).toBeTruthy();
  });

  it('a stored queue without reservedAt requeues everything on restart (documented old behavior)', async () => {
    setLimit(5);
    const done = writeAd('done', PUBLISHED);
    const open = writeAd('open', UNPUBLISHED);
    seedDataset(ws, 'publish-queue', { entries: [], reserved: [done, open] });
    await initPublishThrottle();
    expect(readPublishLog()).toHaveLength(0);
    expect(readQueue(ws).entries.map((e) => e.file).sort()).toEqual([done, open].sort());
  });

  it('leaves the reservation alone while a detached bot still holds the browser profile', async () => {
    const a = writeAd('a');
    const profileDir = path.join(ws, '.temp', 'browser-profile');
    fs.mkdirSync(profileDir, { recursive: true });
    fs.symlinkSync(`host-${process.pid}`, path.join(profileDir, 'SingletonLock'));
    await writeQueue(ws, { entries: [], reserved: [a], reservedAt: STARTED });
    await initPublishThrottle();
    expect(readQueue(ws).reserved).toEqual([a]);
    expect(readPublishLog()).toHaveLength(0);
  });

  it('a cancelled ghost whose reservation a successor took changes nothing', async () => {
    setLimit(5);
    const a = writeAd('a', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [a] });
    await onPublishJobFinished(batchJob([a], { status: 'failed', exit_code: -1, reservation_released: true, output: '--- Job abgebrochen ---' }));
    expect(readQueue(ws)).toMatchObject({ reserved: [a], entries: [] });
    expect(readQueue(ws).stop).toBeUndefined();
    expect(readPublishLog()).toHaveLength(0);
  });
});

const CAPTCHA_LOG = '[INFO]  # Captcha erkannt\n';
const AUTO_CANCEL_PAUSE = '--- Job automatisch abgebrochen: keine Antwort auf die Anmeldeaufforderung seit 30 Minuten ---\n';

describe('a captcha nobody solves', () => {
  it('stops the queue and pushes once when the watchdog cancels the paused job', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { exit_code: -1, output: CAPTCHA_LOG + AUTO_CANCEL_PAUSE }));
    expect(readQueue(ws).stop).toMatchObject({ reason: 'captcha' });
    expect(h.notifyCaptchaStop).toHaveBeenCalledTimes(1);
    expect(h.notifyPublishFailedStop).not.toHaveBeenCalled();
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('reads only the last attempt: a captcha of an earlier attempt is no reason to stop', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { exit_code: 1, output: `${CAPTCHA_LOG}new attempt: boom\n`, run_output_start: CAPTCHA_LOG.length }));
    expect(readQueue(ws).stop).toBeUndefined();
  });
});

describe('a bot that needs the user', () => {
  it('stops the account at once on a login wall, with one push, and does not start again', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { status: 'login_required' }));
    expect(readQueue(ws).stop).toMatchObject({ reason: 'failed', detail: 'login' });
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual([open]);
    expect(h.notifyPublishFailedStop).toHaveBeenCalledWith(ws, 'login');
    await vi.advanceTimersByTimeAsync(2 * 3_600_000);
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('stops on an unanswered login or payment pause, but not on a stalled run', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { exit_code: -1, output: '--- Job automatisch abgebrochen: kein Output seit 10 Minuten ---\n' }));
    expect(readQueue(ws).stop).toBeUndefined();

    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { exit_code: -1, output: AUTO_CANCEL_PAUSE.replace('Anmeldeaufforderung', 'Bezahlaufforderung') }));
    expect(readQueue(ws).stop).toMatchObject({ reason: 'failed' });
    expect(h.notifyPublishFailedStop).toHaveBeenCalledTimes(1);
  });

  it('stops a job that waits for an MFA code for too long', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { status: 'mfa_required', mfa_required: true }));
    await vi.advanceTimersByTimeAsync(29 * 60_000);
    expect(readQueue(ws).reserved).toEqual([open]);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(readQueue(ws)).toMatchObject({ reserved: [], stop: { reason: 'failed' }, entries: [{ file: open }] });
    expect(h.notifyPublishFailedStop).toHaveBeenCalledWith(ws, 'login');
  });

  it('leaves a job alone whose code was entered (the flag is cleared), however long its restart ran', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    const answered = batchJob([open], { status: 'mfa_required', mfa_required: true });
    await onPublishJobFinished(answered);
    answered.mfa_required = false;
    await vi.advanceTimersByTimeAsync(2 * 3_600_000);
    expect(readQueue(ws).stop).toBeUndefined();
    expect(h.notifyPublishFailedStop).not.toHaveBeenCalled();
  });

  it('checks again while a run of the account is live instead of giving up', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    h.jobs.set('other', { job_id: 'other', workspace: ws, status: 'running' });
    await onPublishJobFinished(batchJob([open], { status: 'mfa_required', mfa_required: true }));
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(readQueue(ws).reserved).toEqual([open]);
    h.jobs.clear();
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(readQueue(ws)).toMatchObject({ reserved: [], stop: { reason: 'failed' } });
  });
});

describe('runs in a row that post nothing', () => {
  const open = () => 'ads/ad_open.yaml';
  const runAndFail = async (over: Partial<Job> = {}) => {
    await writeQueue(ws, { ...readQueue(ws), entries: [], reserved: [open()] });
    await onPublishJobFinished(batchJob([open()], { output: 'boom', ...over }));
  };

  it('waits 5 min, then 15 min, then stops with one push', async () => {
    writeAd('open', UNPUBLISHED);
    await runAndFail();
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(h.startJob).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(61_000);
    expect(h.startJob).toHaveBeenCalledTimes(1);

    await runAndFail();
    await vi.advanceTimersByTimeAsync(14 * 60_000);
    expect(h.startJob).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(h.startJob).toHaveBeenCalledTimes(2);

    await runAndFail();
    expect(readQueue(ws).stop).toMatchObject({ reason: 'failed' });
    expect(readQueue(ws).failures).toBeUndefined();
    expect(h.notifyPublishFailedStop).toHaveBeenCalledTimes(1);
    expect(h.notifyPublishFailedStop).toHaveBeenCalledWith(ws, 'repeated');
    expect(readQueue(ws).stop).toMatchObject({ reason: 'failed', detail: 'failures' });
    await vi.advanceTimersByTimeAsync(3 * 3_600_000);
    expect(h.startJob).toHaveBeenCalledTimes(2);
  });

  it('starts the count over with the first published ad', async () => {
    writeAd('open', UNPUBLISHED);
    await runAndFail();
    await runAndFail();
    expect(readQueue(ws).failures).toBe(2);
    const done = writeAd('done', PUBLISHED);
    await writeQueue(ws, { ...readQueue(ws), entries: [], reserved: [done, open()] });
    await onPublishJobFinished(batchJob([done, open()], { output: 'boom' }));
    expect(readQueue(ws).failures).toBeUndefined();
    expect(readQueue(ws).stop).toBeUndefined();
  });

  it('a manual publish and a resume do not wait for the pause; a scheduled one reports it', async () => {
    writeAd('open', UNPUBLISHED);
    writeAd('fresh');
    await runAndFail();
    const scheduled = await submitPublish(ws, 'u1', { ads: 'new', files: ['ads/ad_fresh.yaml'] }, { feesConfirmed: false, source: 'schedule' });
    expect(scheduled.started).toBeUndefined();
    expect(scheduled.waitReason).toBe('failed');
    expect(scheduled.nextStartAt).toBe(new Date(NOW.getTime() + 5 * 60_000).toISOString());
    expect(h.startJob).not.toHaveBeenCalled();

    const manual = await submitPublish(ws, 'u1', { ads: 'new', files: ['ads/ad_fresh.yaml'] }, { feesConfirmed: false, source: 'manual' });
    expect(manual.started).toBeDefined();
    expect(startedFiles(0).sort()).toEqual(['ads/ad_fresh.yaml', 'ads/ad_open.yaml']);
  });

  it('releaseNow(resume) ignores the pause but not a stop', async () => {
    writeAd('open', UNPUBLISHED);
    await runAndFail();
    await releaseNow('resume');
    expect(startedFiles(0)).toEqual(['ads/ad_open.yaml']);

    await writeQueue(ws, { entries: [entry('ads/ad_open.yaml')], reserved: [], stop: { reason: 'failed', since: STARTED } });
    await releaseNow('resume');
    expect(h.startJob).toHaveBeenCalledTimes(1);
  });
});

describe('what returns to the queue keeps its entry', () => {
  it('a failed batch brings back keep-old and the fee consent of its ads', async () => {
    const a = writeAd('a', UNPUBLISHED);
    await writeQueue(ws, { entries: [entry(a, { keepOld: true, feesConfirmed: true, source: 'manual', kind: 'due' })], reserved: [] });
    await releaseNow('timer');
    expect(readQueue(ws).reservedEntries).toHaveLength(1);
    await onPublishJobFinished(batchJob([a], { output: 'boom' }));
    expect(readQueue(ws).entries).toMatchObject([{ file: a, keepOld: true, feesConfirmed: true, kind: 'due', enqueuedAt: '1970-01-01T00:00:00.000Z' }]);
    expect(readQueue(ws).reservedEntries).toBeUndefined();
  });

  it('a restart does too, and rebuilds only a file without a saved entry', async () => {
    setLimit(5);
    await recordPublished({ at: '2026-12-13T11:50:00.000Z', workspace: ws, count: 5 });
    const saved = writeAd('saved', UNPUBLISHED);
    const unknown = writeAd('unknown', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [saved, unknown], reservedEntries: [entry(saved, { keepOld: true, feesConfirmed: true })], reservedAt: STARTED });
    await initPublishThrottle();
    expect(readQueue(ws).entries).toMatchObject([{ file: saved, keepOld: true, feesConfirmed: true }, { file: unknown, keepOld: false, feesConfirmed: false }]);
  });

  it('drops the saved entries of files that are no longer reserved when the queue is read', async () => {
    await writeQueue(ws, { entries: [], reserved: ['ads/ad_x.yaml'], reservedEntries: [entry('ads/ad_x.yaml'), entry('ads/ad_y.yaml')], failures: 2 });
    expect(readQueue(ws)).toMatchObject({ reservedEntries: [{ file: 'ads/ad_x.yaml' }], failures: 2 });
  });

  it('without the time the batch began nothing counts as published', async () => {
    setLimit(5);
    await recordPublished({ at: '2026-12-13T11:50:00.000Z', workspace: ws, count: 5 });
    const looksDone = writeAd('done', PUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [looksDone] });
    await initPublishThrottle();
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual([looksDone]);
    expect(readPublishLog()).toHaveLength(1);
  });
});

describe('fees are re-checked for every entry without the user\'s fee consent', () => {
  const paidAs = (approximate: boolean) => (_ws: string, _catalog: unknown, _listed: unknown, targets: { item: { file: string } }[]) =>
    targets.map((ad) => ({ ad, notice: { approximate, price: '9,99 €' } }));
  const skippedNote = () => expect(h.recordSkippedJob).toHaveBeenCalledWith('publish --ads=all', ws, 'scheduler', 'publish-queue', expect.stringContaining('[Gebühren] 1 Anzeige übersprungen – kostet bei Kleinanzeigen Geld'), { kind: 'limit' });

  it('skips a scheduled ad that now costs money, estimate or not, with a log line and a skipped job', async () => {
    h.paid.mockImplementation(paidAs(true));
    const a = writeAd('a');
    await writeQueue(ws, { entries: [entry(a, { source: 'schedule' })], reserved: [] });
    await releaseNow('timer');
    expect(h.startJob).not.toHaveBeenCalled();
    expect(readQueue(ws).entries).toEqual([]);
    skippedNote();
  });

  it('skips a manual ad that Kleinanzeigen\'s rules name as paid, like the publish gate would have stopped it', async () => {
    h.paid.mockImplementation(paidAs(false));
    const a = writeAd('a');
    await writeQueue(ws, { entries: [entry(a, { source: 'manual' })], reserved: [] });
    await releaseNow('timer');
    expect(h.startJob).not.toHaveBeenCalled();
    expect(readQueue(ws).entries).toEqual([]);
    skippedNote();
  });

  it('starts a manual ad that only a local estimate calls paid (the gate shows estimates as hints only)', async () => {
    h.paid.mockImplementation(paidAs(true));
    const a = writeAd('a');
    await writeQueue(ws, { entries: [entry(a, { source: 'manual' })], reserved: [] });
    await releaseNow('timer');
    expect(startedFiles(0)).toEqual([a]);
  });

  it('never re-checks an entry the user confirmed the fees for', async () => {
    h.paid.mockImplementation(paidAs(false));
    const a = writeAd('a');
    const b = writeAd('b');
    await writeQueue(ws, { entries: [entry(a, { source: 'manual', feesConfirmed: true }), entry(b, { source: 'schedule', feesConfirmed: true })], reserved: [] });
    await releaseNow('timer');
    expect(startedFiles(0)).toEqual([a, b]);
    expect(h.paid).not.toHaveBeenCalled();
  });

  it('leaves a trace in the job list when every released ad was broken', async () => {
    const broken = writeAd('half', { category: carLeaf().category, special_attributes: {} });
    await writeQueue(ws, { entries: [entry(broken)], reserved: [] });
    await releaseNow('timer');
    expect(h.startJob).not.toHaveBeenCalled();
    expect(h.recordSkippedJob).toHaveBeenCalledWith('publish --ads=all', ws, 'scheduler', 'publish-queue', '[Prüfung] 1 Anzeige entfernt – unvollständig', { kind: 'limit' });
  });
});

describe('release safety', () => {
  it('a job that fails the moment it starts cannot start another account\'s batch twice', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-other-'));
    try {
      h.users = { owner: ws, other };
      await writeQueue(ws, { entries: [entry(writeAd('a'))], reserved: [] });
      await writeQueue(other, { entries: [entry(writeAd('b', {}, other))], reserved: [] });
      h.startJob.mockImplementation((command: string, workspace: string, userId: string, _by: unknown, _vis: unknown, options: { files: string[] }) => {
        const job = { job_id: `j${h.startJob.mock.calls.length}`, command, workspace, user_id: userId, ...options };
        if (workspace === ws) void onPublishJobFinished({ ...job, status: 'failed', started_at: STARTED, output: 'boom' } as Job);
        return job;
      });
      await releaseNow('timer');
      expect(h.startJob.mock.calls.filter((c) => c[1] === other)).toHaveLength(1);
      // the instantly failed account keeps its pause: it did not start again
      expect(h.startJob.mock.calls.filter((c) => c[1] === ws)).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(4 * 60_000);
      expect(h.startJob.mock.calls.filter((c) => c[1] === ws)).toHaveLength(1);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it('a batch takes only files that are still queued', async () => {
    await writeQueue(ws, { entries: [entry('ads/ad_a.yaml')], reserved: ['ads/ad_b.yaml'] });
    await startReleasedBatch(ws, 'u1', ['ads/ad_a.yaml', 'ads/ad_b.yaml'], {});
    expect(startedFiles(0)).toEqual(['ads/ad_a.yaml']);
    h.startJob.mockClear();
    expect(await startReleasedBatch(ws, 'u1', ['ads/ad_b.yaml'], {})).toEqual([]);
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('ignoring the limit for one account keeps the timer of the others', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-other-'));
    try {
      h.users = { owner: ws, other };
      setLimit(5, 'account');
      await recordPublished({ at: '2026-12-13T11:00:00.000Z', workspace: other, count: 5 });
      await writeQueue(ws, { entries: [entry(writeAd('a1')), entry(writeAd('a2'))], reserved: [] });
      await writeQueue(other, { entries: [entry(writeAd('b', {}, other))], reserved: [] });
      await releaseNow('ignore-limit', ws);
      expect(h.startJob.mock.calls.map((c) => c[1])).toEqual([ws]);
      await vi.advanceTimersByTimeAsync(2 * 3_600_000 + 60_000);
      expect(h.startJob.mock.calls.map((c) => c[1])).toEqual([ws, other]);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it('does not write to the workspace of a deleted user', async () => {
    const gone = path.join(ws, 'users', 'gone');
    await onPublishJobFinished(batchJob(['ads/ad_x.yaml'], { workspace: gone, output: 'boom' }));
    expect(fs.existsSync(gone)).toBe(false);
  });
});

describe('ads the bot rejects', () => {
  const FINISHED = '2026-12-13 10:00:00,000 [INFO]  -> FEHLER: Anzeige [x] abgelehnt\n[INFO]  FERTIG: 1 Anzeigen von 2 veröffentlicht (1 fehlgeschlagen)\n';
  const SUMMARY = (ok: number, failedCount: number) => `[INFO]  FERTIG: ${ok} Anzeigen veröffentlicht (${failedCount} fehlgeschlagen)\n`;

  it('a run where every ad of several failed is a failure of the run: counted, at the front, no rejection', async () => {
    const a = writeAd('a', UNPUBLISHED);
    const b = writeAd('b', UNPUBLISHED);
    const waiting = writeAd('waiting');
    await writeQueue(ws, { entries: [entry(waiting)], reserved: [a, b], reservedEntries: [entry(a), entry(b)] });
    await onPublishJobFinished(batchJob([a, b], { output: SUMMARY(0, 2) }));
    const state = readQueue(ws);
    expect(state.failures).toBe(1);
    expect(state.entries.map((e) => e.file)).toEqual([a, b, waiting]);
    expect(state.entries.every((e) => e.rejections === undefined)).toBe(true);
  });

  it('a single ad that failed is that ad\'s rejection, not the account\'s', async () => {
    setLimit(5);
    await recordPublished({ at: '2026-12-13T11:50:00.000Z', workspace: ws, count: 5 });
    const a = writeAd('a', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [a], reservedEntries: [entry(a)] });
    await onPublishJobFinished(batchJob([a], { output: SUMMARY(0, 1) }));
    expect(readQueue(ws).failures).toBeUndefined();
    expect(readQueue(ws).entries[0].rejections).toBe(1);
  });

  it('a summary text inside an ad title is no summary line', async () => {
    setLimit(5);
    await recordPublished({ at: '2026-12-13T11:50:00.000Z', workspace: ws, count: 5 });
    const a = writeAd('a', UNPUBLISHED);
    const b = writeAd('b', PUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [a, b], reservedEntries: [entry(a), entry(b)] });
    await onPublishJobFinished(batchJob([a, b], { output: '[INFO]  Processing ad \'FERTIG: Sofa\'\n' }));
    expect(readQueue(ws).entries[0].rejections).toBeUndefined();
  });

  it('delete lines before the publish are no success: two due ads that both failed are a failure of the run', async () => {
    const a = writeAd('a', UNPUBLISHED);
    const b = writeAd('b', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [a, b], reservedEntries: [entry(a, { kind: 'due' }), entry(b, { kind: 'due' })] });
    const output = '[INFO]  -> ERFOLG: Anzeige [A] (ID: 1) gelöscht\n[INFO]  -> ERFOLG: Anzeige [B] (ID: 2) gelöscht\n[INFO]  FERTIG: 0 Anzeigen erneut veröffentlicht (2 fehlgeschlagen)\n';
    await onPublishJobFinished(batchJob([a, b], { output }));
    expect(readQueue(ws).failures).toBe(1);
    expect(readQueue(ws).entries.every((e) => e.rejections === undefined)).toBe(true);
  });

  it('a publish confirmation line is a success: the failed ad is that ad\'s rejection', async () => {
    setLimit(5);
    await recordPublished({ at: '2026-12-13T11:50:00.000Z', workspace: ws, count: 5 });
    const a = writeAd('a', UNPUBLISHED);
    const b = writeAd('b', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [a, b], reservedEntries: [entry(a), entry(b)] });
    await onPublishJobFinished(batchJob([a, b], { output: '[INFO]  -> ERFOLG: Anzeige mit ID 1 veröffentlicht\n[INFO]  FERTIG: 1 Anzeigen veröffentlicht (1 fehlgeschlagen)\n' }));
    expect(readQueue(ws).failures).toBeUndefined();
  });

  it('a captcha solved in the browser (the user resumed the job) does not stop the queue when the run fails later for another reason', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    const output = [
      '[INFO]  # Captcha vorhanden! Bitte lösen Sie das Captcha.',
      '[INFO]  Eine Taste drücken, um fortzufahren...',
      RESUMED_LINE,
      "[INFO]  Processing ad 'open'",
      '[FEHLER]  Verbindung abgebrochen',
    ].join('\n');
    await onPublishJobFinished(batchJob([open], { exit_code: 1, output }));
    expect(readQueue(ws).stop).toBeUndefined();
    expect(h.notifyCaptchaStop).not.toHaveBeenCalled();
  });

  it('a captcha wait nobody solved still stops the queue, also after posted ads and app log lines', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    const output = [
      '[INFO]  -> ERFOLG: Anzeige mit ID 1 veröffentlicht',
      '[SYNC] 1 Online-IDs aktualisiert',
      '[INFO]  # Captcha vorhanden! Bitte lösen Sie das Captcha.',
      '[INFO]  Eine Taste drücken, um fortzufahren...',
      '[SYNC] Online-IDs aktualisiert',
    ].join('\n');
    await onPublishJobFinished(batchJob([open], { exit_code: 1, output }));
    expect(readQueue(ws).stop).toMatchObject({ reason: 'captcha' });
    expect(h.notifyCaptchaStop).toHaveBeenCalledTimes(1);
  });

  it('the Auth0 token wait is no captcha stop', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { exit_code: 1, output: '[INFO]  Auth0-Captcha erkannt, warte auf Token...\n[FEHLER]  Verbindung abgebrochen' }));
    expect(readQueue(ws).stop).toBeUndefined();
    expect(h.notifyCaptchaStop).not.toHaveBeenCalled();
  });

  it('an ad title that contains the captcha phrase in a log line is no captcha stop', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { exit_code: 1, output: "[INFO]  Processing ad 'Captcha erkannt'\n[INFO]  Processing ad '# Captcha vorhanden'\n[FEHLER]  Verbindung abgebrochen" }));
    expect(readQueue(ws).stop).not.toMatchObject({ reason: 'captcha' });
    expect(h.notifyCaptchaStop).not.toHaveBeenCalled();
  });

  it('a title that contains the word is no publish confirmation', async () => {
    setLimit(5);
    await recordPublished({ at: '2026-12-13T11:50:00.000Z', workspace: ws, count: 5 });
    const a = writeAd('a', UNPUBLISHED);
    const b = writeAd('b', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [a, b], reservedEntries: [entry(a), entry(b)] });
    await onPublishJobFinished(batchJob([a, b], { output: '[INFO]  -> ERFOLG: Anzeige [Sofa veröffentlicht] gelöscht\n[INFO]  FERTIG: 0 Anzeigen veröffentlicht (2 fehlgeschlagen)\n' }));
    expect(readQueue(ws).failures).toBe(1);
    expect(readQueue(ws).entries.every((e) => e.rejections === undefined)).toBe(true);
  });

  it('a payment stop ends the account even when the run is reported with errors after a published ad', async () => {
    const done = writeAd('done', PUBLISHED);
    const a = writeAd('a', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [done, a], reservedEntries: [entry(done), entry(a)] });
    await onPublishJobFinished(batchJob([done, a], { status: 'completed_with_errors', output: `${PAYMENT_STOP_LINE}\n` }));
    expect(readQueue(ws).stop).toMatchObject({ reason: 'failed', detail: 'payment' });
    expect(h.notifyPublishFailedStop).toHaveBeenCalledWith(ws, 'payment');
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('a headless run ended at the payment form stops the account with the payment push', async () => {
    const a = writeAd('a', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [a], reservedEntries: [entry(a)] });
    await onPublishJobFinished(batchJob([a], { exit_code: 143, output: `${PAYMENT_STOP_LINE}\n` }));
    expect(readQueue(ws).stop?.reason).toBe('failed');
    expect(h.notifyPublishFailedStop).toHaveBeenCalledWith(ws, 'payment');
    expect(readQueue(ws).failures).toBeUndefined();
  });

  it('one rejected ad goes behind the waiting ads and never stops the account', async () => {
    setLimit(5);
    await recordPublished({ at: '2026-12-13T11:50:00.000Z', workspace: ws, count: 5 });
    const done = writeAd('done', PUBLISHED);
    const bad = writeAd('bad', UNPUBLISHED);
    const waiting = writeAd('waiting');
    await writeQueue(ws, { entries: [entry(waiting)], reserved: [done, bad], reservedEntries: [entry(done), entry(bad)], failures: 2 });
    await onPublishJobFinished(batchJob([done, bad], { status: 'completed_with_errors', output: FINISHED }));
    const state = readQueue(ws);
    expect(state.stop).toBeUndefined();
    expect(state.failures).toBeUndefined();
    expect(state.entries.map((e) => e.file)).toEqual([waiting, bad]);
    expect(state.entries[1].rejections).toBe(1);
  });

  it('drops it after the third rejection, with a line in the job log and no stop', async () => {
    const bad = writeAd('bad', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [bad], reservedEntries: [entry(bad, { rejections: 2 })] });
    const job = batchJob([bad], { status: 'completed_with_errors', output: FINISHED });
    await onPublishJobFinished(job);
    expect(readQueue(ws)).toMatchObject({ entries: [], reserved: [] });
    expect(readQueue(ws).stop).toBeUndefined();
    expect(job.output).toContain('[Prüfung] 1 Anzeige nach 3 Fehlversuchen aus der Warteschlange genommen');
  });

  it('a run without any report of its ads counts against the account', async () => {
    const bad = writeAd('bad', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [bad], reservedEntries: [entry(bad)] });
    await onPublishJobFinished(batchJob([bad], { output: 'Failed to connect' }));
    expect(readQueue(ws).failures).toBe(1);
    expect(readQueue(ws).entries[0].rejections).toBeUndefined();
  });
});

describe('stops by rank', () => {
  it('a failed stop replaces a quota stop and the push goes out', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open], stop: { reason: 'quota', since: STARTED } });
    await onPublishJobFinished(batchJob([open], { status: 'login_required' }));
    expect(readQueue(ws).stop?.reason).toBe('failed');
    expect(h.notifyPublishFailedStop).toHaveBeenCalledTimes(1);
  });

  it('a lower stop never replaces a higher one', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open], stop: { reason: 'cancelled', since: STARTED } });
    await onPublishJobFinished(batchJob([open], { status: 'login_required' }));
    expect(readQueue(ws).stop?.reason).toBe('cancelled');
    expect(h.notifyPublishFailedStop).not.toHaveBeenCalled();
  });

  it('an unanswered payment pause says so in the push', async () => {
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open] });
    await onPublishJobFinished(batchJob([open], { exit_code: -1, output: AUTO_CANCEL_PAUSE.replace('Anmeldeaufforderung', 'Bezahlaufforderung') }));
    expect(h.notifyPublishFailedStop).toHaveBeenCalledWith(ws, 'payment');
  });
});

describe('an MFA restart on a stopped account', () => {
  it('keeps the saved entry of its ads', async () => {
    const a = writeAd('a', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [a], reservedEntries: [entry(a, { source: 'schedule', kind: 'due', feesConfirmed: true, keepOld: true })], stop: { reason: 'captcha', since: STARTED } });
    await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=all', files: [a], started_at: STARTED });
    expect(readQueue(ws).entries).toMatchObject([{ file: a, source: 'schedule', kind: 'due', feesConfirmed: true, keepOld: true }]);
  });
});

describe('a job that gave up waiting for the MFA code', () => {
  it('is no longer waiting for a code: a code entered later starts none of its files again', async () => {
    const a = writeAd('a', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [a], reservedEntries: [entry(a)] });
    const job = batchJob([a], { status: 'mfa_required', mfa_required: true });
    await onPublishJobFinished(job);
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(job.mfa_required).toBe(false);
    expect(readQueue(ws)).toMatchObject({ reserved: [], entries: [{ file: a }] });

    await resumeAccount(ws);
    h.startJob.mockClear();
    const result = await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=all', files: [a], started_at: STARTED });
    expect(result).toEqual({ requeued: 0 });
    expect(h.startJob).not.toHaveBeenCalled();
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual([a]);
  });

  it('an admin pause holds the files of a restart that is still reserved', async () => {
    const a = writeAd('a', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [a], reservedEntries: [entry(a)], adminPaused: { since: STARTED } });
    const result = await restartPublishAfterMfa(ws, 'u1', { command: 'publish --ads=all', files: [a], started_at: STARTED });
    expect(result.started).toBeUndefined();
    expect(readQueue(ws)).toMatchObject({ reserved: [], entries: [{ file: a }] });
  });
});

describe('the admin pause', () => {
  it('holds every account, also one with nothing queued, until the admin lifts it', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-other-'));
    try {
      h.users = { owner: ws, other };
      const a = writeAd('a');
      const b = writeAd('b', {}, other);
      await writeQueue(ws, { entries: [entry(a)], reserved: [] });
      expect(await pauseAllQueues()).toBe(2);
      expect(readQueue(ws).adminPaused).toBeDefined();
      expect(readQueue(other).adminPaused).toBeDefined();

      await writeQueue(other, { ...readQueue(other), entries: [entry(b)] });
      await releaseNow('timer');
      expect(h.startJob).not.toHaveBeenCalled();

      // Neither the user's resume nor a lifted captcha ends it.
      await writeQueue(ws, { ...readQueue(ws), stop: { reason: 'captcha', since: STARTED } });
      await resumeAccount(ws);
      await releaseNow('resume', ws);
      expect(readQueue(ws).stop).toBeUndefined();
      expect(readQueue(ws).adminPaused).toBeDefined();
      expect(h.startJob).not.toHaveBeenCalled();

      await resumeAdminPause(ws);
      await releaseNow('resume');
      expect(h.startJob.mock.calls.map((c) => c[1])).toEqual([ws]);
      expect(readQueue(other).adminPaused).toBeDefined();

      await resumeAdminPause();
      await releaseNow('resume');
      expect(h.startJob.mock.calls.map((c) => c[1])).toEqual([ws, other]);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it('also holds the ads a running batch gives back, and creates no queue for a workspace that does not exist', async () => {
    const gone = path.join(ws, 'users', 'gone');
    h.users = { owner: ws, gone };
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [open], reservedEntries: [entry(open)] });
    expect(await pauseAllQueues()).toBe(1);
    expect(fs.existsSync(gone)).toBe(false);

    await onPublishJobFinished(batchJob([open], { output: 'boom' }));
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect(h.startJob).not.toHaveBeenCalled();
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual([open]);
  });

  it('leaves the bot dir out when users exist and it belongs to none of them', async () => {
    const user = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-user-'));
    try {
      h.users = { u: user };
      expect(await pauseAllQueues()).toBe(1);
      expect(readQueue(user).adminPaused).toBeDefined();
      expect(readQueue(ws).adminPaused).toBeUndefined();
    } finally {
      fs.rmSync(user, { recursive: true, force: true });
    }
  });

  it('pauses the bot dir in the single-user layout', async () => {
    expect(await pauseAllQueues()).toBe(1);
    expect(readQueue(ws).adminPaused).toBeDefined();
  });
});

describe('liftLoginStop', () => {
  it('lifts only the own login stop and leaves a captcha stop of another account', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-other-'));
    try {
      h.users = { owner: ws, other };
      setLimit(null, 'shared');
      await writeQueue(ws, { entries: [], reserved: [], stop: { reason: 'failed', detail: 'login', since: STARTED }, failures: 2 });
      await writeQueue(other, { entries: [], reserved: [], stop: { reason: 'captcha', since: STARTED } });
      await liftLoginStop(ws);
      expect(readQueue(ws).stop).toBeUndefined();
      expect(readQueue(ws).failures).toBeUndefined();
      expect(readQueue(other).stop).toMatchObject({ reason: 'captcha' });
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it('keeps an own captcha stop', async () => {
    await writeQueue(ws, { entries: [], reserved: [], stop: { reason: 'captcha', since: STARTED } });
    await liftLoginStop(ws);
    expect(readQueue(ws).stop).toMatchObject({ reason: 'captcha' });
  });
});

describe('a malformed queue file of one account', () => {
  it('does not stop the release for the others', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-other-'));
    try {
      h.users = { owner: ws, other };
      const a = writeAd('a');
      await writeQueue(ws, { entries: [entry(a)], reserved: [] });
      seedDataset(other, 'publish-queue', { entries: [{ file: 'ads/x.yaml', kind: 'new' }], reserved: [], stop: { reason: 'nope', since: 'x' } });
      await releaseNow('timer');
      expect(h.startJob.mock.calls.map((c) => c[1])).toEqual([ws]);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });
});

describe('ads the bot renamed after republishing them', () => {
  const RENAMED = '2026-12-13 10:05:00,000 [INFO] Lokale Pfadumbenennung (ID 100 -> ID 200): ad file\n';
  const POSTED = '2026-12-13 10:05:00,000 [INFO]  -> ERFOLG: Anzeige mit ID 200 veröffentlicht\n';

  it('a failed run counts the renamed ad as published and returns only the other ad to the queue', async () => {
    setLimit(5);
    await recordPublished({ at: '2026-12-13T11:50:00.000Z', workspace: ws, count: 4 });
    const renamed = writeAd('100', { id: 100 });
    const open = writeAd('open', UNPUBLISHED);
    await writeQueue(ws, { entries: [], reserved: [renamed, open], reservedEntries: [entry(renamed, { kind: 'due', adId: 100 }), entry(open)] });
    fs.renameSync(path.join(ws, renamed), path.join(ws, 'ads/ad_200.yaml'));
    await onPublishJobFinished(batchJob([renamed, open], { exit_code: 1, output: `${RENAMED}${POSTED}[FEHLER] Verbindung abgebrochen\n` }));
    const state = readQueue(ws);
    expect(state.reserved).toEqual([]);
    expect(state.entries.map((e) => e.file)).toEqual([open]);
    expect(readPublishLog().map((r) => r.count)).toEqual([4, 1]);
  });

  it('a completed run counts every file it left no trace for as published', async () => {
    const vanished = writeAd('100', { id: 100 });
    await writeQueue(ws, { entries: [], reserved: [vanished], reservedEntries: [entry(vanished, { kind: 'due', adId: 100 })] });
    fs.rmSync(path.join(ws, vanished));
    await onPublishJobFinished(batchJob([vanished], { status: 'completed', exit_code: 0, output: '' }));
    expect(readQueue(ws).reserved).toEqual([]);
    expect(readPublishLog()).toMatchObject([{ workspace: ws, count: 1 }]);
  });
});

describe('a hold set while a release is under way', () => {
  it('a stop set between the plan and the start releases nothing for that account', async () => {
    setLimit(5);
    const a = writeAd('a');
    await writeQueue(ws, { entries: [entry(a)], reserved: [] });
    const pending = releaseNow('timer'); // runs up to its first await: the plan is made on the queue as it is now
    await writeQueue(ws, { ...readQueue(ws), stop: { reason: 'captcha', since: '2026-12-13T10:00:00.000Z' } });
    const results = await pending;
    expect(h.startJob).not.toHaveBeenCalled();
    expect(results.get(ws)?.jobs ?? []).toEqual([]);
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual([a]);
  });

  it('an admin pause set the same way holds the account too', async () => {
    setLimit(5);
    const a = writeAd('a');
    await writeQueue(ws, { entries: [entry(a)], reserved: [] });
    const pending = releaseNow('timer');
    await writeQueue(ws, { ...readQueue(ws), adminPaused: { since: '2026-12-13T10:00:00.000Z' } });
    await pending;
    expect(h.startJob).not.toHaveBeenCalled();
  });
});

describe('the plan of one release', () => {
  it('reads the publish log once per loop iteration, together with the account view', async () => {
    setLimit(5);
    const spy = vi.mocked(readPublishLog);
    await writeQueue(ws, { entries: [entry(writeAd('a'))], reserved: [] });
    spy.mockClear();
    await releaseNow('timer');
    expect(spy).toHaveBeenCalledTimes(1);

    // An ad that is gone is dropped in the last look; the plan is made again on a fresh view and a fresh log.
    await writeQueue(ws, { entries: [entry('ads/gone.yaml'), entry(writeAd('b'))], reserved: [] });
    spy.mockClear();
    await releaseNow('timer');
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
