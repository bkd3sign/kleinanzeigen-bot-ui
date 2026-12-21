import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

// The fresh Kleinanzeigen sync after a finished job (hooks.runCompletionHooks) rewrites ad files/stats: the next queued
// job must not start while it runs — but a hanging sync must never block the queue longer than 30 s.
const { env, started, retryDeferredSync } = vi.hoisted(() => ({
  retryDeferredSync: vi.fn(),
  env: {
    outcome: 'completed' as 'completed' | 'failed' | 'cancelled',
    sync: undefined as undefined | (() => Promise<void> | undefined),
    hooks: undefined as undefined | (() => Promise<void>),
  },
  started: [] as string[],
}));

vi.mock('@/lib/bot/runner', () => ({
  hasBrowserConnectionError: () => false,
  runBotCommand: vi.fn(async (_command: string, jobId: string) => {
    const job = (globalThis as unknown as { __jobs: Map<string, import('@/types/bot').Job> }).__jobs.get(jobId)!;
    started.push(jobId);
    job.status = env.outcome === 'completed' ? 'completed' : 'failed';
    job.exit_code = env.outcome === 'completed' ? 0 : env.outcome === 'cancelled' ? -1 : 1;
  }),
}));
vi.mock('@/lib/bot/hooks', () => ({
  onJobStarting: vi.fn(),
  runCompletionHooks: vi.fn(async () => {
    await env.hooks?.();
    return { sync: env.sync?.() };
  }),
}));
vi.mock('@/lib/bot/legacy/inactive-ids', () => ({ activateForLegacyBot: vi.fn(async () => {}), restoreLegacyFlips: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => ({ stopForBot: vi.fn(async () => {}), restartAllBrowserless: vi.fn(async () => {}) }));
vi.mock('@/lib/bot/browser-cleanup', () => ({ ensureProfileFreeForLaunch: vi.fn(async () => ({ free: true, holders: [] })) }));
vi.mock('@/lib/yaml/config', () => ({ readMergedConfig: () => ({ browser: { mode: 'headless' } }) }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncSession: () => undefined, isVncWindowIdle: () => true, stopVncKiosk: vi.fn(async () => {}) }));
vi.mock('@/lib/vnc/stack', () => ({ isVncStackAvailable: () => true }));
vi.mock('@/lib/bot/auto-visible', () => ({ AUTO_VISIBLE_DAYS: 7, autoVisibleUntil: () => null, recordHeadlessRejection: vi.fn() }));
vi.mock('@/lib/stats/live-sync', () => ({ retryDeferredSync }));

import { jobs, startJob } from '../jobs';
import { isQueueBusy, isPostJobPhaseOf, forceAdvanceQueue } from '../queue';

const tick = (ms = 10) => vi.advanceTimersByTimeAsync(ms);

// One fake clock for the whole file: the queue is global, a wait started in one test must still time out in the next.
beforeAll(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(async () => {
  env.sync = undefined;
  env.hooks = undefined;
  env.outcome = 'completed';
  await tick(65_000); // drain what an earlier test left in the shared queue (its sync waits time out)
  await tick(65_000);
  jobs.clear();
  started.length = 0;
  retryDeferredSync.mockReset();
});

/** Two verify jobs: the first runs at once, the second waits behind it. */
async function twoJobs() {
  const first = startJob('verify', '/ws-sync-1', 'u1');
  const second = startJob('verify', '/ws-sync-2', 'u1');
  await tick();
  return { first, second };
}

describe('queue: next job after the post-job sync', () => {
  it('waits for the sync to settle before the next job starts', async () => {
    let settle!: () => void;
    env.sync = () => new Promise<void>((resolve) => { settle = resolve; });
    const { first, second } = await twoJobs();
    expect(started).toEqual([first.job_id]);
    await tick(5_000);
    expect(started).toEqual([first.job_id]); // still waiting
    expect(isQueueBusy()).toBe(true);

    settle();
    await tick();
    expect(started).toEqual([first.job_id, second.job_id]);
  });

  it('proceeds after 30 s when the sync hangs, and says so in the finished job log', async () => {
    env.sync = () => new Promise<void>(() => {});
    const { first, second } = await twoJobs();
    await tick(29_000);
    expect(started).toEqual([first.job_id]);

    await tick(1_500);
    expect(started).toEqual([first.job_id, second.job_id]);
    // Like every job-log line: a leading newline (the bot's output has no trailing one) and the local timestamp.
    expect(jobs.get(first.job_id)?.output).toMatch(/\n\[Warteschlange\] \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},\d{3} Status-Abgleich läuft noch \(> 30 s\) – der nächste Lauf startet trotzdem$/);
  });

  it('does not promise a next run when no job is queued', async () => {
    env.sync = () => new Promise<void>(() => {});
    const only = startJob('verify', '/ws-sync-solo', 'u1');
    await tick(31_000);
    const output = jobs.get(only.job_id)?.output ?? '';
    expect(output).toContain('Status-Abgleich läuft noch (> 30 s)');
    expect(output).not.toContain('nächste Lauf');
  });

  it('does not wait for a sync that failed (a rejected sync frees the queue at once)', async () => {
    env.sync = () => Promise.reject(new Error('KA down'));
    const { first, second } = await twoJobs();
    expect(started).toEqual([first.job_id, second.job_id]);
  });

  it('does not wait when no sync was started', async () => {
    env.sync = () => undefined;
    const { first, second } = await twoJobs();
    expect(started).toEqual([first.job_id, second.job_id]);
  });

  it.each(['failed', 'cancelled'] as const)('does not wait after a %s job', async (outcome) => {
    env.outcome = outcome;
    env.sync = () => new Promise<void>(() => {});
    const { first, second } = await twoJobs();
    expect(started).toEqual([first.job_id, second.job_id]);
  });

  // The local hook writes (settings, ad files) of a finished job always land before the next job starts, a failed one included.
  it.each(['completed', 'failed'] as const)('does not start the next job before the hook writes of a %s job finished', async (outcome) => {
    env.outcome = outcome;
    let finishWrites!: () => void;
    // only the first job's hook phase hangs; the next job's must not
    env.hooks = () => {
      env.hooks = undefined;
      return new Promise<void>((resolve) => { finishWrites = resolve; });
    };
    const { first, second } = await twoJobs();
    await tick(40_000); // far beyond the bounded sync wait: the hook phase is not bounded
    expect(started).toEqual([first.job_id]);
    expect(isQueueBusy()).toBe(true);

    finishWrites();
    await tick();
    expect(started).toEqual([first.job_id, second.job_id]);
  });

  it('keeps a new job from jumping the wait (the slot stays busy)', async () => {
    let settle!: () => void;
    env.sync = () => new Promise<void>((resolve) => { settle = resolve; });
    const { first, second } = await twoJobs();
    const third = startJob('verify', '/ws-sync-3', 'u1');
    await tick();
    expect(started).toEqual([first.job_id]);
    settle();
    await tick(50);
    expect(started.slice(0, 2)).toEqual([first.job_id, second.job_id]);
    expect(started).not.toContain(third.job_id); // the second job's own sync still holds the slot
    await tick(31_000); // … until it times out
    expect(started).toEqual([first.job_id, second.job_id, third.job_id]);
  });
});

// The slot is free again: syncs that found the browser busy are repeated (once, and only for an empty queue).
describe('queue: deferred syncs after the browser is released', () => {
  it('repeats them once the last job is done, not between two queued jobs', async () => {
    const { first, second } = await twoJobs();
    expect(started).toEqual([first.job_id, second.job_id]);
    await tick(50);
    expect(isQueueBusy()).toBe(false);
    expect(retryDeferredSync).toHaveBeenCalledTimes(1);
  });

  it('repeats them after a cancelled job was force-advanced', async () => {
    const queueState = globalThis as unknown as { __botQueueRunning: string | null }; // the queue's own global slot
    queueState.__botQueueRunning = 'cancelled-job';
    forceAdvanceQueue('cancelled-job');
    await tick(50);
    expect(retryDeferredSync).toHaveBeenCalledTimes(1);
  });

  it('warns instead of swallowing a failing retry', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    retryDeferredSync.mockImplementationOnce(() => { throw new Error('sync broke'); });
    startJob('verify', '/ws-sync-warn', 'u1');
    await tick(50);
    expect(warn).toHaveBeenCalledWith('[browser] deferred sync retry failed:', expect.any(Error));
    warn.mockRestore();
  });
});

describe('queue: isPostJobPhaseOf', () => {
  it('is true for the workspace of a finished job whose sync holds the slot, false for others and while running', async () => {
    env.sync = () => new Promise<void>(() => {});
    const only = startJob('verify', '/ws-post-1', 'u1');
    await tick();
    // runBotCommand has completed the job; its sync keeps the slot.
    expect(isQueueBusy()).toBe(true);
    expect(isPostJobPhaseOf('/ws-post-1')).toBe(true);
    expect(isPostJobPhaseOf('/ws-other')).toBe(false);

    jobs.get(only.job_id)!.status = 'running';
    expect(isPostJobPhaseOf('/ws-post-1')).toBe(false);
    jobs.get(only.job_id)!.status = 'waiting_for_user';
    expect(isPostJobPhaseOf('/ws-post-1')).toBe(false);
  });

  it('is false when the queue is idle', async () => {
    await tick(31_000);
    expect(isQueueBusy()).toBe(false);
    expect(isPostJobPhaseOf('/ws-post-1')).toBe(false);
  });
});
