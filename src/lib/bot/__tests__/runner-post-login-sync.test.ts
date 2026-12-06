// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';

const { spawned, syncKaState } = vi.hoisted(() => ({
  spawned: [] as Array<EventEmitter & { stdout: PassThrough; stderr: PassThrough; stdin: PassThrough; pid: number }>,
  syncKaState: vi.fn(),
}));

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
vi.mock('@/lib/bot/cdp-scripts', () => ({ extractCDPPort: () => 9222, injectExtensionScripts: vi.fn(async () => {}) }));
vi.mock('@/lib/stats/cookie-hook', () => ({ hookCookiesAfterLogin: vi.fn(async () => {}) }));
vi.mock('@/lib/stats/sync-flight', () => ({ syncKaState }));
vi.mock('@/lib/bot/hooks', () => ({ syncOnlineIdsFromApi: vi.fn() }));
vi.mock('@/lib/browser/login', () => ({ requestSmsCodeOnPort: vi.fn() }));
vi.mock('@/lib/vnc/lifecycle', () => ({ startVncDisplay: vi.fn(), stopVncKiosk: vi.fn(), stopVncLogin: vi.fn(), getVncSession: vi.fn(), ensureDesktopGeometry: vi.fn() }));

import { runBotCommand } from '../runner';
import { jobs } from '@/lib/bot/jobs';

beforeEach(() => {
  jobs.clear();
  spawned.length = 0;
  syncKaState.mockReset();
});

async function runWithSync(result: unknown): Promise<string> {
  syncKaState.mockResolvedValue(result);
  jobs.set('j1', { job_id: 'j1', command: 'version', status: 'running', workspace: '/ws', output: '', started_at: '' } as never);
  const done = runBotCommand('version', 'j1', '/ws');
  await vi.waitFor(() => expect(spawned).toHaveLength(1));
  spawned[0].stdout.write('DevTools listening on ws://127.0.0.1:9222/devtools/browser/x\n');
  await vi.waitFor(() => expect(syncKaState).toHaveBeenCalled());
  await vi.waitFor(() => expect(jobs.get('j1')!.output).toContain('Status-Abgleich'));
  const output = jobs.get('j1')!.output;
  spawned[0].emit('close', 0);
  await done;
  return output;
}

describe('the post-login sync of a bot job', () => {
  it("passes the job's CDP port so the bot's own browser answers it", async () => {
    await runWithSync({ status: 'ok', ads: [] });
    expect(syncKaState).toHaveBeenCalledWith('/ws', expect.any(Function), { browserPort: 9222 });
  });

  // Contention matrix, bot-running row: the job log explains the wait.
  it('logs why a deferred sync waits', async () => {
    const output = await runWithSync({ status: 'deferred' });
    expect(output).toContain('Status-Abgleich wartet: Ein Bot-Lauf nutzt gerade den Browser');
  });
});
