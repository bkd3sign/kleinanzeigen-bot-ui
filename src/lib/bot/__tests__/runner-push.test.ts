// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';

const { spawned, seen } = vi.hoisted(() => ({
  spawned: [] as Array<EventEmitter & { stdout: PassThrough; stderr: PassThrough; stdin: PassThrough; pid: number }>,
  seen: [] as Array<{ status: string; jobStatus: string }>,
}));

vi.mock('child_process', () => ({
  spawn: vi.fn(() => {
    const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), pid: 0 });
    spawned.push(proc);
    return proc;
  }),
}));
vi.mock('@/lib/push/messages', () => ({
  notifyJobStatus: (job: { status: string }, status: string) => seen.push({ status, jobStatus: job.status }),
  notifySkippedRun: vi.fn(),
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

import { runBotCommand } from '../runner';
import { jobs } from '@/lib/bot/jobs';
import type { Job } from '@/types/bot';

beforeEach(() => {
  jobs.clear();
  spawned.length = 0;
  seen.length = 0;
});

describe('runBotCommand: MFA push', () => {
  // The MFA resolver never solves a challenge on its own (it needs the user's code), so there is nothing to wait for:
  // the push fires when the bot output shows the challenge, whether or not /api/bot/mfa/prepare was ever called.
  it('mfa detection pushes once even when prepare was never called', async () => {
    jobs.set('j1', { job_id: 'j1', command: 'publish', status: 'running', workspace: '/ws', output: '', started_at: '' } as Job);
    const done = runBotCommand('publish', 'j1', '/ws');
    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    spawned[0].stdout.write('2026 INFO mfa-sms-challenge detected\n');
    await new Promise((r) => setImmediate(r));
    spawned[0].stdout.write('more output\nmfa-sms-challenge again\n');
    await new Promise((r) => setImmediate(r));
    expect(seen).toEqual([{ status: 'mfa_required', jobStatus: 'running' }]);
    expect(jobs.get('j1')?.mfa_required).toBe(true);
    spawned[0].emit('close', 1);
    await done;
    // The terminal mfa_required is reported by the queue (deduplicated against this one); the runner adds nothing.
    expect(seen).toHaveLength(1);
  });

  it('an email verification challenge pushes too', async () => {
    jobs.set('j2', { job_id: 'j2', command: 'publish', status: 'running', workspace: '/ws', output: '', started_at: '' } as Job);
    const done = runBotCommand('publish', 'j2', '/ws');
    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    spawned[0].stdout.write('Device verification message detected\n');
    await new Promise((r) => setImmediate(r));
    expect(seen).toEqual([{ status: 'mfa_required', jobStatus: 'running' }]);
    spawned[0].emit('close', 1);
    await done;
  });

  it('plain output pushes nothing', async () => {
    jobs.set('j3', { job_id: 'j3', command: 'verify', status: 'running', workspace: '/ws', output: '', started_at: '' } as Job);
    const done = runBotCommand('verify', 'j3', '/ws');
    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    spawned[0].stdout.write('all fine\n');
    await new Promise((r) => setImmediate(r));
    spawned[0].emit('close', 0);
    await done;
    expect(seen).toEqual([]);
  });
});
