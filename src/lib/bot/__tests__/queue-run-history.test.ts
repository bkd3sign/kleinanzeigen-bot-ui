// @vitest-environment node
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '@/types/bot';

const { script } = vi.hoisted(() => ({
  // What each run of the mocked bot does, in order; the last entry repeats.
  script: { runs: [] as Array<{ status: string; exitCode?: number; output?: string; issues?: number }>, count: 0, connectionError: false },
}));

vi.mock('@/lib/bot/runner', () => ({
  hasBrowserConnectionError: () => script.connectionError,
  runBotCommand: vi.fn(async (_command: string, jobId: string) => {
    const job = (globalThis as unknown as { __jobs: Map<string, Job> }).__jobs.get(jobId)!;
    const step = script.runs[Math.min(script.count++, script.runs.length - 1)];
    job.status = step.status as typeof job.status;
    job.exit_code = step.exitCode ?? (step.status === 'completed' ? 0 : 1);
    job.output += step.output ?? '';
    job.finished_at = new Date(Date.parse(job.started_at) + 4000).toISOString();
    if (step.issues) {
      job.ad_issues = Array.from({ length: step.issues }, () => ({ title: 'Geheimer Titel', area: 'rejected', message: 'Beschreibung' })) as never;
    }
  }),
}));
vi.mock('@/lib/push/messages', () => ({ notifyJobStatus: vi.fn(), notifySkippedRun: vi.fn() }));
vi.mock('@/lib/bot/hooks', () => ({ onJobStarting: vi.fn(), runCompletionHooks: vi.fn() }));
vi.mock('@/lib/bot/legacy/inactive-ids', () => ({ activateForLegacyBot: vi.fn(async () => {}), restoreLegacyFlips: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => ({ stopForBot: vi.fn(async () => {}), restartAllBrowserless: vi.fn(async () => {}) }));
vi.mock('@/lib/bot/browser-cleanup', () => ({ ensureProfileFreeForLaunch: vi.fn(async () => ({ free: true, holders: [] })) }));
vi.mock('@/lib/yaml/config', () => ({ readMergedConfig: () => ({ browser: { mode: 'auto' } }) }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncSession: () => undefined, isVncWindowIdle: () => true, stopVncKiosk: vi.fn(async () => {}) }));
vi.mock('@/lib/vnc/stack', () => ({ isVncStackAvailable: () => true }));
vi.mock('@/lib/bot/auto-visible', () => ({ AUTO_VISIBLE_DAYS: 7, autoVisibleUntil: () => null, recordHeadlessRejection: () => new Date() }));

import { dataset } from '@/lib/store/dataset';
import type { JobRun } from '@/lib/store/history-datasets';
import { jobs, startJob } from '../jobs';
import { cancelPendingRetry } from '../queue';

async function settle(jobId: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const job = jobs.get(jobId);
    if (job && job.status !== 'running' && job.status !== 'queued') {
      await new Promise((r) => setTimeout(r, 25));
      if (jobs.get(jobId)?.status !== 'running') return;
    }
    await new Promise((r) => setTimeout(r, 5));
  }
}

let root: string;
let ws: string;
const runs = () => {
  const ds = dataset<JobRun>('jobs', ws);
  return ds.months().flatMap((m) => ds.entriesOf(m));
};

const origPlatform = process.platform;
const origDisplay = process.env.DISPLAY;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-runs-'));
  vi.stubEnv('BOT_DIR', root);
  ws = path.join(root, 'users', 'anna');
  fs.mkdirSync(ws, { recursive: true });
  jobs.clear();
  Object.assign(script, { runs: [{ status: 'completed' }], count: 0, connectionError: false });
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  delete process.env.DISPLAY;
});
afterEach(() => {
  for (const id of jobs.keys()) cancelPendingRetry(id);
  Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true });
  if (origDisplay !== undefined) process.env.DISPLAY = origDisplay;
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('queue: run history', () => {
  it('stores one entry per finished run: command, result, duration, rejections, no ad text', async () => {
    script.runs = [{ status: 'completed_with_errors', issues: 2 }];
    const job = startJob('publish --ads=due', ws, 'u1');
    await settle(job.job_id);
    const stored = runs();
    expect(stored).toHaveLength(1);
    expect(stored[0].value).toEqual({ id: job.job_id, command: 'publish --ads=due', result: 'completed_with_errors', durationMs: 4000, rejections: 2 });
    expect(JSON.stringify(stored)).not.toContain('Geheimer Titel');
  });

  it('records a cancelled run as cancelled', async () => {
    script.runs = [{ status: 'failed', exitCode: -1 }];
    const job = startJob('verify', ws, 'u1');
    await settle(job.job_id);
    expect(runs().map((e) => e.value.result)).toEqual(['cancelled']);
  });

  it('a run that is retried automatically is recorded once, by its last attempt', async () => {
    script.runs = [{ status: 'failed' }, { status: 'completed' }];
    script.connectionError = true;
    const job = startJob('verify', ws, 'u1');
    await settle(job.job_id);
    expect(script.count).toBe(2);
    expect(runs().map((e) => e.value.result)).toEqual(['completed']);
  });

  it('keeps the history of two workspaces apart', async () => {
    const other = path.join(root, 'users', 'ben');
    fs.mkdirSync(other, { recursive: true });
    const a = startJob('verify', ws, 'u1');
    await settle(a.job_id);
    const b = startJob('verify', other, 'u2');
    await settle(b.job_id);
    expect(runs().map((e) => e.value.id)).toEqual([a.job_id]);
    const ds = dataset<JobRun>('jobs', other);
    expect(ds.months().flatMap((m) => ds.entriesOf(m)).map((e) => e.value.id)).toEqual([b.job_id]);
  });
});
