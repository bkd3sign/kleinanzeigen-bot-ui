import { describe, it, expect, vi, beforeEach } from 'vitest';

const { runs, env } = vi.hoisted(() => ({ runs: [] as number[], env: { failAll: false } }));

// Reads the job map lazily from globalThis: importing jobs here would close the cycle jobs → queue → runner.
vi.mock('@/lib/bot/runner', () => ({
  hasBrowserConnectionError: (output: string) => output.includes('Failed to connect to browser'),
  runBotCommand: vi.fn(async (_command: string, jobId: string) => {
    const job = (globalThis as unknown as { __jobs: Map<string, import('@/types/bot').Job> }).__jobs.get(jobId)!;
    runs.push(runs.length + 1);
    const fails = env.failAll || runs.length === 1;
    job.status = fails ? 'failed' : 'completed';
    job.output += fails ? 'Failed to connect to browser\n' : 'FERTIG\n';
    // No delayed re-queue after the in-place retry: this test is about the log only.
    if (env.failAll) job.retry_count = 1;
  }),
}));
vi.mock('@/lib/bot/hooks', () => ({ onJobStarting: vi.fn(), onJobCompleted: vi.fn() }));
vi.mock('@/lib/bot/legacy/inactive-ids', () => ({ activateForLegacyBot: vi.fn(async () => {}), restoreLegacyFlips: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => ({ stopForBot: vi.fn(async () => {}), restartAllBrowserless: vi.fn(async () => {}) }));
vi.mock('@/lib/bot/browser-cleanup', () => ({ ensureProfileFreeForLaunch: vi.fn(async () => true), getProfileHolderPids: vi.fn(async () => []) }));
vi.mock('@/lib/yaml/config', () => ({ readMergedConfig: () => ({ browser: { mode: 'headless' } }) }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncSession: () => undefined, isVncWindowIdle: () => true, stopVncKiosk: vi.fn(async () => {}) }));
vi.mock('@/lib/vnc/stack', () => ({ isVncStackAvailable: () => false }));

import { jobs, startJob } from '../jobs';

async function settle(jobId: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const s = jobs.get(jobId)?.status;
    if (s !== 'running' && s !== 'queued') return;
    await new Promise((r) => setTimeout(r, 5));
  }
}

beforeEach(() => {
  jobs.clear();
  runs.length = 0;
  env.failAll = false;
});

describe('queue: in-place browser retry', () => {
  // The retry resets the job log; the lines written before the run (e.g. the quota override) must not be lost.
  it('keeps the lines written before the run at the top of the log', async () => {
    const line = '[Kontingent] übergangen – 100 von 100 genutzt, 1 neue Anzeige angefragt';
    const job = startJob('publish --ads=new', '/ws-startlog', 'u1', undefined, false, { log: [line] });
    await settle(job.job_id);
    expect(runs).toHaveLength(2);
    const done = jobs.get(job.job_id)!;
    expect(done.status).toBe('completed');
    expect(done.output).toBe(`${line}\nFERTIG\n`);
  });

  it('starts the retry with an empty log when there were no such lines', async () => {
    const job = startJob('publish --ads=new', '/ws-startlog2', 'u1');
    await settle(job.job_id);
    expect(jobs.get(job.job_id)!.output).toBe('FERTIG\n');
  });

  // The retry error that is appended after a second failure was captured with the log lines on top.
  it('shows the lines once, not twice, when the retry fails as well', async () => {
    env.failAll = true;
    const line = '[Kontingent] übergangen – 100 von 100 genutzt, 1 neue Anzeige angefragt';
    const job = startJob('publish --ads=new', '/ws-startlog3', 'u1', undefined, false, { log: [line] });
    await settle(job.job_id);
    const out = jobs.get(job.job_id)!.output;
    expect(out.split(line)).toHaveLength(2);
    expect(out).toContain('[Vorheriger Versuch]');
  });
});
