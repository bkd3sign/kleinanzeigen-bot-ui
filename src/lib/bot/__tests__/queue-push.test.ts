import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { script, notifyJobStatus } = vi.hoisted(() => ({
  // What each run of the mocked bot does, in order; the last entry repeats.
  script: { runs: [] as Array<{ status: string; exitCode?: number; output?: string }>, count: 0, connectionError: false },
  notifyJobStatus: vi.fn(),
}));

// Reads the job map lazily from globalThis: importing jobs here would close the cycle jobs → queue → runner.
vi.mock('@/lib/bot/runner', () => ({
  hasBrowserConnectionError: () => script.connectionError,
  runBotCommand: vi.fn(async (_command: string, jobId: string) => {
    const job = (globalThis as unknown as { __jobs: Map<string, import('@/types/bot').Job> }).__jobs.get(jobId)!;
    const step = script.runs[Math.min(script.count++, script.runs.length - 1)];
    job.status = step.status as typeof job.status;
    job.exit_code = step.exitCode ?? (step.status === 'completed' ? 0 : 1);
    job.output += step.output ?? '';
  }),
}));
vi.mock('@/lib/push/messages', () => ({ notifyJobStatus, notifySkippedRun: vi.fn() }));
vi.mock('@/lib/bot/hooks', () => ({ onJobStarting: vi.fn(), onJobCompleted: vi.fn() }));
vi.mock('@/lib/bot/legacy/inactive-ids', () => ({ activateForLegacyBot: vi.fn(async () => {}), restoreLegacyFlips: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => ({ stopForBot: vi.fn(async () => {}), restartAllBrowserless: vi.fn(async () => {}) }));
vi.mock('@/lib/bot/browser-cleanup', () => ({ ensureProfileFreeForLaunch: vi.fn(async () => true), getProfileHolderPids: vi.fn(async () => []) }));
vi.mock('@/lib/yaml/config', () => ({ readMergedConfig: () => ({ browser: { mode: 'auto' } }) }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncSession: () => undefined, isVncWindowIdle: () => true, stopVncKiosk: vi.fn(async () => {}) }));
vi.mock('@/lib/vnc/stack', () => ({ isVncStackAvailable: () => true }));
vi.mock('@/lib/bot/auto-visible', () => ({ AUTO_VISIBLE_DAYS: 7, autoVisibleUntil: () => null, recordHeadlessRejection: () => new Date() }));

import { jobs, startJob } from '../jobs';
import { cancelPendingRetry } from '../queue';

const LOGIN_WALL = 'Auth0-Verifikation nach Absenden blieb unklar: STILL_ON_PASSWORD_PAGE + IP_RANGE_BLOCKED\n';

async function settle(jobId: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const job = jobs.get(jobId);
    // Give the queue's finally block a turn after the status left running.
    if (job && job.status !== 'running' && job.status !== 'queued') {
      await new Promise((r) => setTimeout(r, 15));
      if (jobs.get(jobId)?.status !== 'running') return;
    }
    await new Promise((r) => setTimeout(r, 5));
  }
}

const origPlatform = process.platform;
const origDisplay = process.env.DISPLAY;
beforeEach(() => {
  jobs.clear();
  notifyJobStatus.mockClear();
  Object.assign(script, { runs: [{ status: 'completed' }], count: 0, connectionError: false });
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  delete process.env.DISPLAY;
});
afterEach(() => {
  for (const id of jobs.keys()) cancelPendingRetry(id);
  Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true });
  if (origDisplay !== undefined) process.env.DISPLAY = origDisplay;
});

describe('queue: terminal push', () => {
  it('reports a finished job once, with its final status', async () => {
    const job = startJob('verify', '/ws', 'u1');
    await settle(job.job_id);
    expect(notifyJobStatus).toHaveBeenCalledTimes(1);
    expect(notifyJobStatus).toHaveBeenCalledWith(expect.objectContaining({ job_id: job.job_id }), 'completed');
  });

  it('reports a failed job', async () => {
    script.runs = [{ status: 'failed' }];
    const job = startJob('verify', '/ws', 'u1');
    await settle(job.job_id);
    expect(notifyJobStatus).toHaveBeenCalledTimes(1);
    expect(notifyJobStatus).toHaveBeenCalledWith(expect.anything(), 'failed');
  });

  it('sends nothing for a job re-queued by profile retry', async () => {
    script.runs = [{ status: 'failed' }];
    script.connectionError = true;
    const job = startJob('verify', '/ws', 'u1');
    await settle(job.job_id);
    expect(jobs.get(job.job_id)?.status).toBe('queued');
    expect(jobs.get(job.job_id)?.retry_count).toBe(1);
    expect(notifyJobStatus).not.toHaveBeenCalled();
  });

  it('sends nothing for a job re-queued by the visible retry, then reports the visible run', async () => {
    script.runs = [{ status: 'login_required', output: LOGIN_WALL }, { status: 'completed' }];
    const job = startJob('publish --ads=due', '/ws', 'u1');
    await settle(job.job_id);
    expect(script.count).toBe(2);
    expect(notifyJobStatus).toHaveBeenCalledTimes(1);
    expect(notifyJobStatus).toHaveBeenCalledWith(expect.anything(), 'completed');
  });

  it('reports the login wall once when the visible retry hits it too', async () => {
    script.runs = [{ status: 'login_required', output: LOGIN_WALL }];
    const job = startJob('publish --ads=due', '/ws', 'u1');
    await settle(job.job_id);
    expect(script.count).toBe(2);
    expect(notifyJobStatus).toHaveBeenCalledTimes(1);
    expect(notifyJobStatus).toHaveBeenCalledWith(expect.anything(), 'login_required');
  });

  it('sends nothing for a cancelled job', async () => {
    script.runs = [{ status: 'failed', exitCode: -1 }];
    const job = startJob('verify', '/ws', 'u1');
    await settle(job.job_id);
    expect(notifyJobStatus).not.toHaveBeenCalled();
  });

  it('a throwing push path never stalls the queue: the next queued job still runs', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    notifyJobStatus.mockImplementation(() => { throw new Error('users.yaml unreadable: anna@example.test'); });
    const first = startJob('verify', '/ws', 'u1');
    const second = startJob('verify', '/ws', 'u1');
    await settle(first.job_id);
    await settle(second.job_id);
    expect(jobs.get(first.job_id)?.status).toBe('completed');
    expect(jobs.get(second.job_id)?.status).toBe('completed');
    expect(script.count).toBe(2);
    expect(warn.mock.calls.flat().join(' ')).not.toContain('anna@example.test');
    warn.mockRestore();
    notifyJobStatus.mockReset();
  });
});
