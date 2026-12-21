import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import type { Job } from '@/types/bot';

// A publish batch runs on exact files: before a failed job runs again, the ads its earlier attempt already posted are dropped, or they
// would be posted twice.
const h = vi.hoisted(() => ({
  jobs: new Map<string, unknown>(),
  runBotCommand: vi.fn(async (_command: string, _jobId: string): Promise<void> => {}),
  onPublishJobFinished: vi.fn(),
}));

vi.mock('@/lib/bot/jobs', () => ({ jobs: h.jobs, cancelJob: vi.fn() }));
vi.mock('@/lib/bot/runner', () => ({ runBotCommand: h.runBotCommand, hasBrowserConnectionError: (output: string) => output.includes('Failed to connect') }));
vi.mock('@/lib/bot/hooks', () => ({ onJobStarting: vi.fn(), runCompletionHooks: vi.fn() }));
vi.mock('@/lib/bot/legacy/inactive-ids', () => ({ activateForLegacyBot: vi.fn(), restoreLegacyFlips: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => ({ stopForBot: vi.fn() }));
vi.mock('@/lib/messaging/release-browser', () => ({ releaseBrowserAndRetrySync: vi.fn() }));
vi.mock('@/lib/bot/browser-cleanup', () => ({ ensureProfileFreeForLaunch: vi.fn(async () => ({ free: true, holders: [] })) }));
vi.mock('@/lib/yaml/config', () => ({ readMergedConfig: () => ({}) }));
vi.mock('@/lib/bot/browser-mode', () => ({
  resolveBrowserMode: () => 'auto', visibleRunTarget: () => 'display', shouldRetryVisible: () => false, canRunVisible: () => true, BROWSER_COMMANDS: new Set(['publish']),
}));
vi.mock('@/lib/bot/diagnostics', () => ({ diagnoseJobOutput: () => [] }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncSession: vi.fn(), isVncWindowIdle: vi.fn(), stopVncKiosk: vi.fn() }));
vi.mock('@/lib/bot/auto-visible', () => ({ autoVisibleUntil: () => null, recordHeadlessRejection: vi.fn(), AUTO_VISIBLE_DAYS: 7 }));
vi.mock('@/lib/push/messages', () => ({ notifyJobStatus: vi.fn() }));
vi.mock('@/lib/publish-throttle/runtime', () => ({ onPublishJobFinished: h.onPublishJobFinished }));

const STARTED = '2026-12-13T10:00:00.000Z';
let ws: string;

const writeAd = (name: string, fields: Record<string, unknown>): string => {
  const rel = `ads/ad_${name}.yaml`;
  fs.mkdirSync(path.join(ws, 'ads'), { recursive: true });
  fs.writeFileSync(path.join(ws, rel), yaml.dump({ title: name, ...fields }));
  return rel;
};

const failedJob = (files: string[], command = 'publish --ads=all'): Job => {
  const job = { job_id: 'j1', command, status: 'failed', started_at: STARTED, output: '', workspace: ws, files } as Job;
  h.jobs.set(job.job_id, job);
  return job;
};

type QueueModule = typeof import('../queue');
let queue: QueueModule;

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-retry-'));
  // Another job holds the slot, so a re-queued job only waits and nothing runs.
  (globalThis as unknown as { __botQueueRunning: string | null }).__botQueueRunning = 'other';
  vi.useFakeTimers();
  queue = await import('../queue');
});
afterEach(() => {
  vi.useRealTimers();
  (globalThis as unknown as { __botQueueRunning: string | null }).__botQueueRunning = null;
  h.jobs.clear();
  fs.rmSync(ws, { recursive: true, force: true });
});

describe.each([
  ['the visible-browser retry', (job: Job) => queue.scheduleVisibleRetry(job, job.command, ws)],
  ['the delayed profile retry', (job: Job) => queue.scheduleProfileRetry(job, job.command, ws)],
])('%s of a publish batch', (_name, retry) => {
  it('re-runs only the ads the failed attempt did not publish', async () => {
    const done = writeAd('done', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' });
    const open = writeAd('open', { id: 2, updated_on: '2020-01-01T00:00:00.000Z' });
    const job = failedJob([done, open]);
    expect(await retry(job)).toBe(true);
    expect(job.files).toEqual([open]);
    expect(job.status).toBe('queued');
    expect(job.output).toContain('bereits veröffentlicht');
  });

  it('does not re-run when every ad was published, and says so in the log', async () => {
    const job = failedJob([writeAd('done', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' })]);
    expect(await retry(job)).toBe(false);
    expect(job.status).toBe('completed');
    expect(job.output).toContain('[Limit] alle Anzeigen bereits veröffentlicht – kein erneuter Lauf');
  });

  it('keeps every file of an attempt that published nothing', async () => {
    const files = [writeAd('a', { updated_on: '2020-01-01T00:00:00.000Z' }), writeAd('b', { id: 5, updated_on: '2020-01-01T00:00:00.000Z' })];
    const job = failedJob([...files]);
    expect(await retry(job)).toBe(true);
    expect(job.files).toEqual(files);
  });
});

describe('the immediate retry after a browser-connection failure', () => {
  beforeEach(() => {
    (globalThis as unknown as { __botQueueRunning: string | null }).__botQueueRunning = null;
    vi.useRealTimers();
  });

  const crashAfterSome = () => {
    let call = 0;
    h.runBotCommand.mockImplementation(async (_command: string, jobId: string) => {
      const job = h.jobs.get(jobId) as Job;
      call++;
      job.status = call === 1 ? 'failed' : 'completed';
      job.output += call === 1 ? 'Failed to connect to browser' : '';
    });
  };

  it('runs again on the ads the first attempt did not publish and keeps the note in the log', async () => {
    const done = writeAd('done', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' });
    const open = writeAd('open', { id: 2, updated_on: '2020-01-01T00:00:00.000Z' });
    const job = failedJob([done, open]);
    job.status = 'queued';
    const seen: string[][] = [];
    h.runBotCommand.mockReset();
    h.runBotCommand.mockImplementationOnce(async (_c: string, jobId: string) => {
      const j = h.jobs.get(jobId) as Job;
      seen.push([...(j.files ?? [])]);
      j.status = 'failed';
      j.output += 'Failed to connect to browser';
    }).mockImplementationOnce(async (_c: string, jobId: string) => {
      const j = h.jobs.get(jobId) as Job;
      seen.push([...(j.files ?? [])]);
      j.status = 'completed';
    });
    queue.enqueueJob(job.job_id, job.command, ws);
    await vi.waitFor(() => expect(seen).toHaveLength(2));
    expect(seen).toEqual([[done, open], [open]]);
    expect(job.output).toContain('[Limit] 1 Anzeige bereits veröffentlicht – nicht erneut gesendet');
  });

  it('does not run again when the first attempt had published every ad', async () => {
    const job = failedJob([writeAd('done', { id: 1, updated_on: '2026-12-13T10:20:00.000Z' })]);
    job.status = 'queued';
    h.runBotCommand.mockReset();
    crashAfterSome();
    queue.enqueueJob(job.job_id, job.command, ws);
    await vi.waitFor(() => expect(job.output).toContain('[Limit] alle Anzeigen bereits veröffentlicht – kein erneuter Lauf'));
    await vi.waitFor(() => expect((globalThis as unknown as { __botQueueRunning: string | null }).__botQueueRunning).toBeNull());
    expect(h.runBotCommand).toHaveBeenCalledTimes(1);
    expect(job.status).toBe('completed');
  });

  it('reports a finished job to the publish throttle once, and a job that waits for a delayed retry not at all', async () => {
    h.onPublishJobFinished.mockClear();
    const job = failedJob([writeAd('open', { updated_on: '2020-01-01T00:00:00.000Z' })]);
    job.status = 'queued';
    h.runBotCommand.mockReset().mockImplementation(async (_c: string, jobId: string) => {
      (h.jobs.get(jobId) as Job).status = 'completed';
    });
    queue.enqueueJob(job.job_id, job.command, ws);
    await vi.waitFor(() => expect(h.onPublishJobFinished).toHaveBeenCalledWith(job));
    expect(h.onPublishJobFinished).toHaveBeenCalledTimes(1);

    h.onPublishJobFinished.mockClear();
    const retried = failedJob([writeAd('again', { updated_on: '2020-01-01T00:00:00.000Z' })]);
    retried.job_id = 'j2';
    h.jobs.set('j2', retried);
    retried.status = 'queued';
    h.runBotCommand.mockReset().mockImplementation(async (_c: string, jobId: string) => {
      const j = h.jobs.get(jobId) as Job;
      j.status = 'failed';
      j.output += 'Failed to connect to browser';
    });
    queue.enqueueJob('j2', retried.command, ws);
    await vi.waitFor(() => expect(retried.status).toBe('queued'));
    await vi.waitFor(() => expect((globalThis as unknown as { __botQueueRunning: string | null }).__botQueueRunning).toBeNull());
    expect(h.onPublishJobFinished).not.toHaveBeenCalled();
  });
});
