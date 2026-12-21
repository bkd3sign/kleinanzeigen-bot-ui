import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { runs, env } = vi.hoisted(() => ({
  runs: [] as number[],
  env: { failFirst: false, afterStop: undefined as undefined | (() => void) },
}));

vi.mock('child_process', () => ({ execFile: vi.fn(), execFileSync: vi.fn() }));
vi.mock('@/lib/bot/runner', () => ({
  hasBrowserConnectionError: (output: string) => output.includes('Failed to connect to browser'),
  runBotCommand: vi.fn(async (_command: string, jobId: string) => {
    const job = (globalThis as unknown as { __jobs: Map<string, import('@/types/bot').Job> }).__jobs.get(jobId)!;
    runs.push(runs.length + 1);
    const fails = env.failFirst && runs.length === 1;
    job.status = fails ? 'failed' : 'completed';
    job.output += fails ? 'Failed to connect to browser\n' : 'FERTIG\n';
  }),
}));
vi.mock('@/lib/bot/hooks', () => ({ onJobStarting: vi.fn(), runCompletionHooks: vi.fn() }));
vi.mock('@/lib/bot/legacy/inactive-ids', () => ({ activateForLegacyBot: vi.fn(async () => {}), restoreLegacyFlips: vi.fn() }));
// Like the real stopForBot: the lock files are swept as the last step; `afterStop` then creates what a browser that is
// still shutting down would leave behind.
vi.mock('@/lib/messaging/gateway', async () => {
  const real = await vi.importActual<typeof import('@/lib/bot/browser-cleanup')>('@/lib/bot/browser-cleanup');
  return {
    stopForBot: vi.fn(async (workspace: string) => { real.cleanBrowserProfile(workspace); env.afterStop?.(); }),
    restartAllBrowserless: vi.fn(async () => {}),
  };
});
vi.mock('@/lib/yaml/config', () => ({ readMergedConfig: () => ({ browser: { mode: 'headless' } }) }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncSession: () => undefined, isVncWindowIdle: () => true, stopVncKiosk: vi.fn(async () => {}) }));
vi.mock('@/lib/vnc/stack', () => ({ isVncStackAvailable: () => false }));

import { execFile } from 'child_process';
import { jobs, startJob } from '../jobs';

const WARNING = 'Prozess-Lookup-Timeout';

type ExecFileCb = (err: Error | null, stdout: string, stderr: string) => void;

let ws: string;
let profileDir: string;

// Drives the fake clock until the job leaves running/queued.
async function settle(jobId: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    const s = jobs.get(jobId)?.status;
    if (s !== 'running' && s !== 'queued') return;
    await vi.advanceTimersByTimeAsync(250);
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
  jobs.clear();
  runs.length = 0;
  env.failFirst = false;
  env.afterStop = undefined;
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-lookup-'));
  profileDir = path.join(ws, '.temp', 'browser-profile');
  fs.mkdirSync(profileDir, { recursive: true });
  // pgrep always times out: no numeric exit code.
  vi.mocked(execFile).mockImplementation(((_f: string, _a: string[], _o: object, cb: ExecFileCb) => {
    cb(Object.assign(new Error('ETIMEDOUT'), { killed: true, signal: 'SIGTERM' }), '', '');
  }) as unknown as typeof execFile);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  fs.rmSync(ws, { recursive: true, force: true });
});

// A live lock whose cmdline cannot be read (no /proc), appearing after the bot-start sweep: the lookup stays undetermined.
function liveUnreadableLock(): void {
  env.afterStop = () => fs.symlinkSync(`somehost-${process.pid}`, path.join(profileDir, 'SingletonLock'));
  const real = fs.readFileSync;
  vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
    if (String(p).startsWith('/proc/')) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return (real as (...a: unknown[]) => unknown)(p, ...rest);
  }) as typeof fs.readFileSync);
}

describe('queue: process lookup timeout', () => {
  it('starts the job without a warning when no lock exists', async () => {
    const job = startJob('publish --ads=new', ws, 'u1');
    await vi.advanceTimersByTimeAsync(1000);
    await settle(job.job_id);

    const done = jobs.get(job.job_id)!;
    expect(runs).toHaveLength(1);
    expect(done.status).toBe('completed');
    expect(done.output).not.toContain(WARNING);
    expect(done.output).not.toContain('[Bereinigung]');
  });

  it('starts anyway and logs the warning when a live lock cannot be judged', async () => {
    liveUnreadableLock();
    const job = startJob('publish --ads=new', ws, 'u1');
    await settle(job.job_id);

    const done = jobs.get(job.job_id)!;
    expect(runs).toHaveLength(1);
    expect(done.status).toBe('completed');
    expect(done.output).toContain('[Bereinigung] Browser-Profil nicht als frei bestätigt (unbestimmt (Prozess-Lookup-Timeout unter Last)) — Start könnte fehlschlagen');
  });

  it('still retries after a browser connection error while the lock stays unjudgeable', async () => {
    liveUnreadableLock();
    env.failFirst = true;
    const job = startJob('publish --ads=new', ws, 'u1');
    await settle(job.job_id);

    expect(runs).toHaveLength(2);
    expect(jobs.get(job.job_id)!.status).toBe('completed');
  });

  it.each([
    ['no lock', () => {}],
    ['live unjudgeable lock', liveUnreadableLock],
  ])('releases the queue slot and starts the next job (%s)', async (_label, arrange) => {
    arrange();
    const first = startJob('publish --ads=new', ws, 'u1');
    const second = startJob('update --ads=all', ws, 'u1');
    await settle(first.job_id);
    await settle(second.job_id);

    expect(jobs.get(first.job_id)!.status).toBe('completed');
    expect(jobs.get(second.job_id)!.status).toBe('completed');
    expect(runs).toHaveLength(2);
  });
});
