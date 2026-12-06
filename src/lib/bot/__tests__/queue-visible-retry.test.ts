import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { runs, env, autoState, mockStopVncKiosk } = vi.hoisted(() => ({
  runs: [] as Array<{ forceVisible: boolean }>,
  env: { vnc: true, mode: 'auto', rejectEveryRun: false },
  autoState: { until: null as Date | null, recorded: 0 },
  mockStopVncKiosk: vi.fn(async () => {}),
}));

// Reads the job map lazily from globalThis: importing jobs here would close the cycle jobs → queue → runner.
vi.mock('@/lib/bot/runner', () => ({
  hasBrowserConnectionError: () => false,
  runBotCommand: vi.fn(async (_command: string, jobId: string) => {
    const job = (globalThis as unknown as { __jobs: Map<string, import('@/types/bot').Job> }).__jobs.get(jobId)!;
    runs.push({ forceVisible: !!job.force_visible });
    const reject = env.rejectEveryRun || runs.length === 1;
    job.status = reject ? 'login_required' : 'completed';
    job.output += reject ? 'Auth0-Verifikation nach Absenden blieb unklar: STILL_ON_PASSWORD_PAGE + IP_RANGE_BLOCKED\n' : 'FERTIG\n';
  }),
}));
vi.mock('@/lib/bot/hooks', () => ({ onJobStarting: vi.fn(), onJobCompleted: vi.fn() }));
vi.mock('@/lib/bot/legacy/inactive-ids', () => ({ activateForLegacyBot: vi.fn(async () => {}), restoreLegacyFlips: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => ({ stopForBot: vi.fn(async () => {}), restartAllBrowserless: vi.fn(async () => {}) }));
vi.mock('@/lib/bot/browser-cleanup', () => ({ ensureProfileFreeForLaunch: vi.fn(async () => true), getProfileHolderPids: vi.fn(async () => []) }));
vi.mock('@/lib/yaml/config', () => ({ readMergedConfig: () => ({ browser: { mode: env.mode } }) }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncSession: () => undefined, isVncWindowIdle: () => true, stopVncKiosk: mockStopVncKiosk }));
vi.mock('@/lib/vnc/stack', () => ({ isVncStackAvailable: () => env.vnc }));
vi.mock('@/lib/bot/auto-visible', () => ({
  AUTO_VISIBLE_DAYS: 7,
  autoVisibleUntil: () => autoState.until,
  recordHeadlessRejection: () => {
    autoState.recorded++;
    autoState.until = new Date('2026-11-29T10:00:00Z');
    return autoState.until;
  },
}));

import { jobs, startJob } from '../jobs';

async function settle(jobId: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const s = jobs.get(jobId)?.status;
    if (s !== 'running' && s !== 'queued') return;
    await new Promise((r) => setTimeout(r, 5));
  }
}

// Headless server (Docker): no native display, visible runs need the VNC stack.
const origPlatform = process.platform;
const origDisplay = process.env.DISPLAY;
beforeEach(() => {
  jobs.clear();
  runs.length = 0;
  Object.assign(env, { vnc: true, mode: 'auto', rejectEveryRun: false });
  Object.assign(autoState, { until: null, recorded: 0 });
  mockStopVncKiosk.mockClear();
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  delete process.env.DISPLAY;
});
afterEach(() => {
  Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true });
  if (origDisplay !== undefined) process.env.DISPLAY = origDisplay;
});

describe('queue: auto run turned away for being invisible', () => {
  it('re-runs the same job once in the visible browser and finishes there', async () => {
    const job = startJob('publish --ads=due', '/ws', 'u1');
    await settle(job.job_id);
    expect(runs).toEqual([{ forceVisible: false }, { forceVisible: true }]);
    expect(jobs.get(job.job_id)?.status).toBe('completed');
    expect(jobs.get(job.job_id)?.output).toContain('Automatischer Wiederholversuch im sichtbaren Browser');
  });

  it('stops after the visible retry when that is rejected too', async () => {
    env.rejectEveryRun = true;
    const job = startJob('publish --ads=due', '/ws', 'u1');
    await settle(job.job_id);
    expect(runs).toHaveLength(2);
    expect(jobs.get(job.job_id)?.status).toBe('login_required');
  });

  it('does not retry without a VNC stack', async () => {
    env.vnc = false;
    const job = startJob('publish --ads=due', '/ws', 'u1');
    await settle(job.job_id);
    expect(runs).toHaveLength(1);
  });
});

describe('queue: learned auto preference', () => {
  it('remembers the rejection so the next runs start visible', async () => {
    const job = startJob('publish --ads=due', '/ws', 'u1');
    await settle(job.job_id);
    expect(autoState.recorded).toBe(1);
    expect(jobs.get(job.job_id)?.output).toContain('die nächsten 7 Tage direkt sichtbar');
  });

  it.each(['publish --ads=due', 'draft --ads=new', 'fields --category=210/217/zubehoer', 'sync-status --ads=all'])(
    'starts an auto run visible right away while the preference is active: %s',
    async (command) => {
      autoState.until = new Date(Date.now() + 86_400_000);
      const job = startJob(command, '/ws', 'u1');
      await settle(job.job_id);
      expect(runs).toEqual([{ forceVisible: true }]);
      expect(jobs.get(job.job_id)?.output).toContain('[Browser] Auto startet sichtbar');
      expect(mockStopVncKiosk).toHaveBeenCalledWith('/ws');
    },
  );

  it('ignores the preference when no visible browser can be shown, and outside auto mode', async () => {
    autoState.until = new Date(Date.now() + 86_400_000);
    env.vnc = false;
    const a = startJob('publish --ads=due', '/ws', 'u1');
    await settle(a.job_id);
    env.vnc = true;
    env.mode = 'headless';
    const b = startJob('publish --ads=due', '/ws', 'u1');
    await settle(b.job_id);
    expect(runs).toEqual([{ forceVisible: false }, { forceVisible: false }]);
  });
});

describe('queue: visible run on the VNC display', () => {
  it.each(['publish --ads=due', 'draft --ads=new', 'fields --category=210/217/zubehoer', 'sync-status --ads=all'])(
    'stops only the kiosk browser before the bot opens its own window: %s',
    async (command) => {
      env.mode = 'visible';
      const job = startJob(command, '/ws', 'u1');
      await settle(job.job_id);
      expect(mockStopVncKiosk).toHaveBeenCalledWith('/ws');
    },
  );

  it('leaves the kiosk alone for an invisible run', async () => {
    env.rejectEveryRun = false;
    autoState.until = null;
    env.vnc = false;
    const job = startJob('publish --ads=due', '/ws', 'u1');
    await settle(job.job_id);
    expect(mockStopVncKiosk).not.toHaveBeenCalled();
  });
});
