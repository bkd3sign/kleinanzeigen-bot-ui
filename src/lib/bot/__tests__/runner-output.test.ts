// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';

const { spawned } = vi.hoisted(() => ({ spawned: [] as Array<EventEmitter & { stdout: PassThrough; stderr: PassThrough; stdin: PassThrough; pid: number }> }));

vi.mock('child_process', () => ({
  spawn: vi.fn(() => {
    const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 0 });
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
vi.mock('@/lib/vnc/lifecycle', () => ({ startVncDisplay: vi.fn(), stopVncKiosk: vi.fn(), stopVncLogin: vi.fn(), getVncSession: vi.fn(), ensureDesktopGeometry: vi.fn() }));

import yaml from 'js-yaml';
import { runBotCommand } from '../runner';
import { jobs } from '@/lib/bot/jobs';
import { writePrivateFileSync } from '@/lib/security/private-file';
import { spawn } from 'child_process';
import { stopVncLogin, stopVncKiosk, startVncDisplay } from '@/lib/vnc/lifecycle';
import { acquireBrowserLock, releaseBrowserLock } from '@/lib/bot/browser-lock';
import type { Job } from '@/types/bot';

beforeEach(() => {
  jobs.clear();
  spawned.length = 0;
});

async function run(priorOutput: string, botOutput: string, exitCode: number): Promise<Job> {
  jobs.set('j1', { job_id: 'j1', command: 'version', status: 'running', workspace: '/ws', output: priorOutput, started_at: '' } as Job);
  const done = runBotCommand('version', 'j1', '/ws');
  await vi.waitFor(() => expect(spawned).toHaveLength(1));
  spawned[0].stdout.write(botOutput);
  await new Promise((r) => setImmediate(r));
  spawned[0].emit('close', exitCode);
  await done;
  return jobs.get('j1')!;
}

describe('runBotCommand: job log across runs', () => {
  // Retry banners, cleanup and compatibility notes are written before the run starts.
  it('keeps lines written before the run at the top of the job log', async () => {
    const banner = '\n--- Kleinanzeigen hat den unsichtbaren Browser abgelehnt. Automatischer Wiederholversuch im sichtbaren Browser ---\n';
    const job = await run(banner, '[INFO] FERTIG\n', 0);
    expect(job.output.startsWith(banner)).toBe(true);
    expect(job.output).toContain('[INFO] FERTIG');
    expect(job.run_output_start).toBe(banner.length);
  });

  // The kept lines may hold the previous attempt's failure; only this run decides the status.
  it('derives the status from this run only, not from the kept earlier attempt', async () => {
    const earlier = '[FEHLER] Failed to connect to browser\n[INFO] 0 erfolgreich, 1 fehlgeschlagen\n--- Automatischer Wiederholversuch gestartet ---\n';
    const job = await run(earlier, '[INFO] FERTIG\n', 0);
    expect(job.status).toBe('completed');
    expect(job.hints).toBeUndefined();
  });
});

describe('runBotCommand: line handling per stream', () => {
  // `fields` prints its JSON to stdout (block-buffered: the closing newline can come last), while log lines go to stderr.
  it('keeps an unfinished stdout line apart from a stderr line that arrives in between', async () => {
    jobs.set('s1', { job_id: 's1', command: 'version', status: 'running', workspace: '/ws', output: '', started_at: '' } as Job);
    const done = runBotCommand('version', 's1', '/ws');
    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    spawned[0].stdout.write('[\n  {}\n]');
    spawned[0].stderr.write('[DEBUG] Schließe Browser-Sitzung...\n');
    spawned[0].stdout.write('\n');
    await new Promise((r) => setImmediate(r));
    spawned[0].emit('close', 0);
    await done;
    const lines = jobs.get('s1')!.output.split('\n').map((l) => l.replace(/^\S+ \S+ /, ''));
    expect(lines).toContain(']');
    expect(lines).toContain('[DEBUG] Schließe Browser-Sitzung...');
  });

  it('drops the carriage return a PTY puts before each newline', async () => {
    const job = await run('', '[\r\n  {}\r\n]\r\n', 0);
    expect(job.output).not.toContain('\r');
    expect(job.output.split('\n').map((l) => l.replace(/^\S+ \S+ /, ''))).toContain(']');
  });
});

describe('runBotCommand: partial publish', () => {
  async function runCommand(command: string, files: string[] | undefined, botOutput: string, exitCode: number): Promise<Job> {
    jobs.set('p1', { job_id: 'p1', command, status: 'running', workspace: '/ws', output: '', started_at: '', files } as Job);
    const done = runBotCommand(command, 'p1', '/ws');
    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    spawned[0].stdout.write(botOutput);
    await new Promise((r) => setImmediate(r));
    spawned[0].emit('close', exitCode);
    await done;
    return jobs.get('p1')!;
  }

  const runConfig = (): Record<string, unknown> => {
    const write = vi.mocked(writePrivateFileSync).mock.calls.at(-1)!;
    return yaml.load(String(write[1])) as Record<string, unknown>;
  };

  beforeEach(() => vi.mocked(writePrivateFileSync).mockClear());

  // If this assignment is lost a partial publish silently becomes `publish --ads=new` for every new ad.
  it('writes exactly the chosen files into the per-run config (escaped), for this run only', async () => {
    await runCommand('publish --ads=new', ['ads/ad_a.yaml', 'ads/ad_[x].yaml'], ' -> 2 Anzeigendateien gefunden\n', 0);
    expect(runConfig().ad_files).toEqual(['./ads/ad_a.yaml', './ads/ad_\\[x\\].yaml']);
  });

  it('leaves ad_files alone for a publish without files and for other commands', async () => {
    await runCommand('publish --ads=new', undefined, ' -> 5 Anzeigendateien gefunden\n', 0);
    expect(runConfig()).not.toHaveProperty('ad_files');
    spawned.length = 0;
    await runCommand('update --ads=all', ['ads/ad_a.yaml'], ' -> 5 Anzeigendateien gefunden\n', 0);
    expect(runConfig()).not.toHaveProperty('ad_files');
  });

  it('fails the job with the mismatch line when the bot found no file although it exited 0', async () => {
    const job = await runCommand('publish --ads=new', ['ads/ad_a.yaml'], ' -> 0 Anzeigendateien gefunden\nFERTIG: Keine neuen/veralteten Anzeigen gefunden.\n', 0);
    expect(job.status).toBe('failed');
    expect(job.exit_code).toBe(1);
    expect(job.output).toContain('[Teilveröffentlichung] Der Bot hat 0 statt der 1 gewählten Anzeigendateien gefunden');
  });

  it('completes when the bot found exactly the chosen files', async () => {
    const job = await runCommand('publish --ads=new', ['ads/ad_a.yaml', 'ads/ad_b.yaml'], ' -> 2 Anzeigendateien gefunden\nFERTIG\n', 0);
    expect(job.status).toBe('completed');
    expect(job.output).not.toContain('[Teilveröffentlichung]');
  });

  it('does not compare anything for a publish without files', async () => {
    const job = await runCommand('publish --ads=new', undefined, ' -> 0 Anzeigendateien gefunden\nFERTIG\n', 0);
    expect(job.status).toBe('completed');
  });

  it('writes exactly the chosen files for a draft run too', async () => {
    await runCommand('draft --ads=new', ['ads/b/ad_b.yaml'], ' -> 1 Anzeigendateien gefunden\n', 0);
    expect(runConfig().ad_files).toEqual(['./ads/b/ad_b.yaml']);
  });

  it('fails a draft run when the bot reports another number of files', async () => {
    const job = await runCommand('draft --ads=new', ['ads/b/ad_b.yaml'], ' -> 2 Anzeigendateien gefunden\n', 0);
    expect(job.status).toBe('failed');
    expect(job.output).toContain('[Entwurf] Der Bot hat 2 statt der 1 gewählten Anzeigendateien gefunden');
  });

  it('lists uncertain and failed drafts as issues of the job', async () => {
    const out = [
      '[INFO] Verarbeite 1/2: [Lampe] aus [ads/a/ad_a.yaml]...',
      '[FEHLER] Der Entwurf für [Lampe] wurde möglicherweise gespeichert (Timeout). Prüfe deine Entwürfe, bevor du es erneut versuchst.',
      '[INFO] Verarbeite 2/2: [Stuhl] aus [ads/b/ad_b.yaml]...',
      '[FEHLER] Entwurf für [Stuhl] konnte nicht gespeichert werden: Kategorie fehlt',
      '[INFO] FERTIG: 0 Entwürfe gespeichert (2 fehlgeschlagen)',
      '',
    ].join('\n');
    const job = await runCommand('draft --ads=new', undefined, out, 1);
    expect(job.ad_issues).toEqual([
      expect.objectContaining({ title: 'Lampe', file: 'ads/a/ad_a.yaml', area: 'submitted', draft: 'uncertain', cause: 'Eventuell trotzdem als Entwurf gespeichert: erst bei Kleinanzeigen unter „Entwürfe“ nachsehen' }),
      expect.objectContaining({ title: 'Stuhl', file: 'ads/b/ad_b.yaml', area: 'action', draft: 'failed', cause: expect.stringContaining('Kategorie fehlt') }),
    ]);
  });
});

describe('runBotCommand: browser lock for the commands that open a browser', () => {
  async function runWithKiosk(command: string): Promise<{ stopped: number; botHoldsLock: boolean }> {
    // Stopping the kiosk frees its lock, as the real lifecycle does.
    vi.mocked(stopVncLogin).mockReset().mockImplementation(async (ws: string) => { releaseBrowserLock(ws, 'vnc'); });
    jobs.set('b1', { job_id: 'b1', command, status: 'running', workspace: '/ws', output: '', started_at: '' } as Job);
    // The kiosk (login browser) holds the profile when the job starts.
    acquireBrowserLock('/ws', 'vnc');
    const done = runBotCommand(command, 'b1', '/ws');
    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    const stopped = vi.mocked(stopVncLogin).mock.calls.length;
    // The bot owns the lock while it runs: the kiosk cannot take it back.
    const botHoldsLock = !acquireBrowserLock('/ws', 'vnc');
    spawned[0].emit('close', 0);
    await done;
    releaseBrowserLock('/ws', 'vnc');
    return { stopped, botHoldsLock };
  }

  it.each(['draft --ads=new', 'fields --category=210/217/zubehoer', 'sync-status --ads=all', 'publish --ads=due'])(
    '%s stops the kiosk first and runs under the bot lock',
    async (command) => {
      expect(await runWithKiosk(command)).toEqual({ stopped: 1, botHoldsLock: true });
    },
  );

  it('status stays out of the browser handling', async () => {
    expect(await runWithKiosk('status')).toEqual({ stopped: 0, botHoldsLock: false });
  });
});

describe('runBotCommand: visible run on the VNC display', () => {
  const origPlatform = process.platform;
  const origDisplay = process.env.DISPLAY;
  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true });
    if (origDisplay !== undefined) process.env.DISPLAY = origDisplay;
    releaseBrowserLock('/ws', 'bot');
  });

  it.each(['draft --ads=new', 'fields --category=210/217/zubehoer', 'sync-status --ads=all'])(
    '%s stops the kiosk, runs in the PTY wrapper and may pause at a login wall',
    async (command) => {
      // Headless server: no native display, so a forced-visible run goes to the VNC display.
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
      delete process.env.DISPLAY;
      vi.mocked(stopVncKiosk).mockReset().mockImplementation(async (ws: string) => { releaseBrowserLock(ws, 'vnc'); });
      vi.mocked(startVncDisplay).mockResolvedValue({ display: 99 } as never);
      vi.mocked(writePrivateFileSync).mockClear();
      vi.mocked(spawn).mockClear();
      jobs.set('v1', { job_id: 'v1', command, status: 'running', workspace: '/ws', output: '', started_at: '', force_visible: true } as Job);
      acquireBrowserLock('/ws', 'vnc');

      const done = runBotCommand(command, 'v1', '/ws');
      await vi.waitFor(() => expect(spawned).toHaveLength(1));
      spawned[0].emit('close', 0);
      await done;

      expect(stopVncKiosk).toHaveBeenCalledWith('/ws');
      expect(vi.mocked(spawn).mock.calls[0][0]).toBe('python3');
      const written = yaml.load(vi.mocked(writePrivateFileSync).mock.calls[0][1] as string) as { diagnostics: Record<string, unknown> };
      expect(written.diagnostics.pause_on_login_detection_failure).toBe(true);
    },
  );
});

