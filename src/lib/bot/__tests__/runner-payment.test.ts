// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';

const { spawned } = vi.hoisted(() => ({ spawned: [] as Array<EventEmitter & { stdout: PassThrough; stderr: PassThrough; stdin: PassThrough; pid: number }> }));

vi.mock('child_process', () => ({
  spawn: vi.fn(() => {
    const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 4242 });
    spawned.push(proc);
    return proc;
  }),
}));
vi.mock('@/lib/yaml/config', () => ({ readMergedConfig: () => ({}) }));
vi.mock('@/lib/security/private-file', () => ({ writePrivateFileSync: vi.fn() }));
vi.mock('@/lib/bot/ad-files-scope', () => ({ scopeAdFilesForCommand: vi.fn() }));
vi.mock('@/lib/bot/cdp-scripts', () => ({ extractCDPPort: () => null, injectExtensionScripts: vi.fn() }));
vi.mock('@/lib/stats/cookie-hook', () => ({ hookCookiesAfterLogin: vi.fn() }));
vi.mock('@/lib/stats/stats-fetcher', () => ({ fetchAdStats: vi.fn() }));
vi.mock('@/lib/bot/hooks', () => ({ syncOnlineIdsFromApi: vi.fn() }));
vi.mock('@/lib/browser/login', () => ({ requestSmsCodeOnPort: vi.fn() }));
vi.mock('@/lib/push/messages', () => ({ notifyJobStatus: vi.fn() }));
vi.mock('@/lib/vnc/lifecycle', () => ({ startVncDisplay: vi.fn(), stopVncKiosk: vi.fn(), stopVncLogin: vi.fn(), getVncSession: vi.fn(), ensureDesktopGeometry: vi.fn() }));

import { runBotCommand, resumePausedJob } from '../runner';
import { jobs } from '@/lib/bot/jobs';
import { startVncDisplay } from '@/lib/vnc/lifecycle';
import { releaseBrowserLock } from '@/lib/bot/browser-lock';
import { ORDER_FORM_HINT, PAYMENT_STOP_LINE } from '@/lib/bot/diagnostics';
import type { Job } from '@/types/bot';

const ORDER_FORM = [
  '[WARNUNG] ############################################',
  '[WARNUNG] # Bestellformular gefunden! Bitte mit der Bezahlung fortfahren.',
  '[WARNUNG] ############################################',
  '',
].join('\n');

let kill: MockInstance<typeof process.kill>;
beforeEach(() => {
  jobs.clear();
  spawned.length = 0;
  kill = vi.spyOn(process, 'kill').mockImplementation(() => true);
});
afterEach(() => {
  kill.mockRestore();
  releaseBrowserLock('/ws', 'bot');
});

const tick = () => new Promise((r) => setImmediate(r));

describe('runBotCommand: Kleinanzeigen order form', () => {
  // Without a TTY the bot would wait on stdin for a payment it never makes, until the 10-minute watchdog.
  it('ends a headless run right away, says why in the log and keeps the payment hint', async () => {
    jobs.set('h1', { job_id: 'h1', command: 'publish --ads=new', status: 'running', workspace: '/ws', output: '', started_at: '' } as Job);
    const done = runBotCommand('publish --ads=new', 'h1', '/ws');
    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    spawned[0].stdout.write(ORDER_FORM);
    await tick();

    expect(kill).toHaveBeenCalledWith(-4242, 'SIGTERM');
    expect(jobs.get('h1')!.output).toContain(PAYMENT_STOP_LINE);
    expect(jobs.get('h1')!.status).toBe('running');

    spawned[0].emit('close', null, 'SIGTERM');
    await done;
    const job = jobs.get('h1')!;
    expect(job.status).toBe('failed');
    expect(job.hints).toContain(ORDER_FORM_HINT);
    expect(job.pause_reason).toBeUndefined();
  });

  it('stops once even when the banner comes again', async () => {
    jobs.set('h2', { job_id: 'h2', command: 'publish --ads=new', status: 'running', workspace: '/ws', output: '', started_at: '' } as Job);
    const done = runBotCommand('publish --ads=new', 'h2', '/ws');
    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    spawned[0].stdout.write(ORDER_FORM);
    spawned[0].stdout.write(ORDER_FORM);
    await tick();
    expect(kill.mock.calls.filter(([, signal]) => signal === 'SIGTERM')).toHaveLength(1);
    expect(jobs.get('h2')!.output.split(PAYMENT_STOP_LINE)).toHaveLength(2);
    spawned[0].emit('close', null, 'SIGTERM');
    await done;
  });

  it('leaves a run without the order form alone', async () => {
    jobs.set('h3', { job_id: 'h3', command: 'publish --ads=new', status: 'running', workspace: '/ws', output: '', started_at: '' } as Job);
    const done = runBotCommand('publish --ads=new', 'h3', '/ws');
    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    spawned[0].stdout.write('[INFO] Anzeige veröffentlicht\n');
    await tick();
    // The run's own end kills its process group anyway; nothing may do so while it runs.
    expect(kill).not.toHaveBeenCalled();
    spawned[0].emit('close', 0);
    await done;
    expect(jobs.get('h3')!.output).not.toContain(PAYMENT_STOP_LINE);
  });

  describe('on the VNC display', () => {
    const origPlatform = process.platform;
    const origDisplay = process.env.DISPLAY;
    afterEach(() => {
      Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true });
      if (origDisplay !== undefined) process.env.DISPLAY = origDisplay;
    });

    // The user watches the bot's browser there and may pay or cancel; the job pauses and says it is about a payment.
    it('pauses as a payment (not a login), keeps the process and clears the reason on resume', async () => {
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
      delete process.env.DISPLAY;
      vi.mocked(startVncDisplay).mockResolvedValue({ display: 99 } as never);
      jobs.set('v1', { job_id: 'v1', command: 'publish --ads=new', status: 'running', workspace: '/ws', output: '', started_at: '', force_visible: true } as Job);
      const done = runBotCommand('publish --ads=new', 'v1', '/ws');
      await vi.waitFor(() => expect(spawned).toHaveLength(1));
      spawned[0].stdout.write(`${ORDER_FORM}Eine Taste drücken, um fortzufahren...`);
      await tick();

      const job = jobs.get('v1')!;
      expect(job.status).toBe('waiting_for_user');
      expect(job.pause_reason).toBe('payment');
      expect(job.output).not.toContain(PAYMENT_STOP_LINE);
      expect(kill).not.toHaveBeenCalledWith(-4242, 'SIGTERM');

      expect(resumePausedJob('v1')).toBe(true);
      expect(job.status).toBe('running');
      expect(job.pause_reason).toBeUndefined();

      spawned[0].emit('close', 0);
      await done;
    });
  });
});
