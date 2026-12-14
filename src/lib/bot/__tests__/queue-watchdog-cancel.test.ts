import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { runs, env, mockStopVncKiosk } = vi.hoisted(() => ({
  runs: [] as Array<{ forceVisible: boolean }>,
  env: {
    behavior: 'cancelled' as 'cancelled' | 'rejected' | 'paused' | 'paused-payment' | 'ok',
    mode: 'visible' as 'auto' | 'visible',
    release: null as null | (() => void),
  },
  mockStopVncKiosk: vi.fn(async () => {}),
}));

// Reads the job map lazily from globalThis: importing jobs here would close the cycle jobs → queue → runner.
vi.mock('@/lib/bot/runner', () => ({
  hasBrowserConnectionError: () => false,
  runBotCommand: vi.fn(async (_command: string, jobId: string) => {
    const job = (globalThis as unknown as { __jobs: Map<string, import('@/types/bot').Job> }).__jobs.get(jobId)!;
    runs.push({ forceVisible: !!job.force_visible });
    if (env.behavior === 'paused' || env.behavior === 'paused-payment') {
      job.status = 'waiting_for_user';
      job.waiting_for_user = true;
      if (env.behavior === 'paused-payment') job.pause_reason = 'payment';
      job.last_output_at = new Date(Date.now() - 31 * 60_000).toISOString();
      await new Promise<void>((resolve) => { env.release = resolve; });
      return;
    }
    if (env.behavior === 'cancelled' || (env.behavior === 'rejected' && !job.force_visible)) {
      // A headless run rejected by Kleinanzeigen; 'cancelled' = the user (or watchdog) then cancelled it.
      job.output += 'Captcha erkannt\n';
      job.status = 'failed';
      job.exit_code = env.behavior === 'cancelled' ? -1 : 1;
      return;
    }
    job.status = 'completed';
  }),
}));
vi.mock('@/lib/bot/hooks', () => ({ onJobStarting: vi.fn(), onJobCompleted: vi.fn() }));
vi.mock('@/lib/bot/legacy/inactive-ids', () => ({ activateForLegacyBot: vi.fn(async () => {}), restoreLegacyFlips: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => ({ stopForBot: vi.fn(async () => {}), restartAllBrowserless: vi.fn(async () => {}) }));
vi.mock('@/lib/bot/browser-cleanup', () => ({ ensureProfileFreeForLaunch: vi.fn(async () => true), getProfileHolderPids: vi.fn(async () => []) }));
vi.mock('@/lib/yaml/config', () => ({ readMergedConfig: () => ({ browser: { mode: env.mode } }) }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncSession: () => undefined, isVncWindowIdle: () => true, stopVncKiosk: mockStopVncKiosk }));
vi.mock('@/lib/vnc/stack', () => ({ isVncStackAvailable: () => true }));
vi.mock('@/lib/bot/auto-visible', () => ({ AUTO_VISIBLE_DAYS: 7, autoVisibleUntil: () => null, recordHeadlessRejection: vi.fn() }));

import { jobs, startJob } from '../jobs';
import { isQueueBusy } from '../queue';

const origPlatform = process.platform;
const origDisplay = process.env.DISPLAY;
beforeEach(() => {
  jobs.clear();
  runs.length = 0;
  env.behavior = 'cancelled';
  env.mode = 'visible';
  env.release = null;
  mockStopVncKiosk.mockClear();
  // Headless server (Docker): visible runs target the VNC display.
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  delete process.env.DISPLAY;
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true });
  if (origDisplay !== undefined) process.env.DISPLAY = origDisplay;
});

describe('queue: cancelled jobs', () => {
  // Control: in AUTO mode the same rejected run, not cancelled, IS re-run visibly once.
  it('re-runs a rejected (not cancelled) AUTO job visibly — the retry path is live', async () => {
    env.behavior = 'rejected';
    env.mode = 'auto';
    startJob('publish --ads=due', '/ws-rejected', 'u1');
    await vi.waitFor(() => expect(runs).toHaveLength(2));
    expect(runs[1].forceVisible).toBe(true);
  });

  it('never re-queues a cancelled job, even when its log shows a headless rejection', async () => {
    env.mode = 'auto';
    const job = startJob('publish --ads=due', '/ws-cancel', 'u1');
    await vi.waitFor(() => expect(runs.length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(isQueueBusy()).toBe(false));
    expect(runs).toHaveLength(1);
    expect(jobs.get(job.job_id)?.status).toBe('failed');
    expect(jobs.get(job.job_id)?.exit_code).toBe(-1);
  });
});

describe('queue: paused job watchdog', () => {
  it('cancels a waiting_for_user job nobody answers so the queue is freed', async () => {
    env.behavior = 'paused';
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const job = startJob('publish --ads=due', '/ws-paused', 'u1');
    await vi.waitFor(() => expect(env.release).not.toBeNull());
    expect(jobs.get(job.job_id)?.status).toBe('waiting_for_user');

    await vi.advanceTimersByTimeAsync(31_000);

    const after = jobs.get(job.job_id)!;
    expect(after.status).toBe('failed');
    expect(after.exit_code).toBe(-1);
    expect(after.output).toContain('keine Antwort auf die Anmeldeaufforderung');
    env.release?.();
  });

  it('names an unanswered order form as a payment request', async () => {
    env.behavior = 'paused-payment';
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const job = startJob('publish --ads=new', '/ws-payment', 'u1');
    await vi.waitFor(() => expect(env.release).not.toBeNull());

    await vi.advanceTimersByTimeAsync(31_000);

    const after = jobs.get(job.job_id)!;
    expect(after.status).toBe('failed');
    expect(after.output).toContain('keine Antwort auf die Bezahlaufforderung');
    expect(after.pause_reason).toBeUndefined();
    env.release?.();
  });
});

describe('queue: non-browser commands', () => {
  it('does not stop the login window for a command that opens no browser', async () => {
    env.behavior = 'ok';
    const job = startJob('status', '/ws-status', 'u1');
    await vi.waitFor(() => expect(jobs.get(job.job_id)?.status).toBe('completed'));
    expect(mockStopVncKiosk).not.toHaveBeenCalled();
  });
});
