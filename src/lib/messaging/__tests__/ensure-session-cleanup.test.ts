import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { fakeProc, spawnStub, cdp } = vi.hoisted(() => {
  const { EventEmitter } = require('events') as typeof import('events');
  const state = { current: null as null | (InstanceType<typeof EventEmitter> & { pid: number }) };
  return {
    fakeProc: state,
    spawnStub: () => {
      const proc = Object.assign(new EventEmitter(), { pid: 424242, kill: () => true, stdout: new EventEmitter(), stderr: new EventEmitter() });
      state.current = proc;
      return proc;
    },
    cdp: { waitForCdp: async () => { throw new Error('CDP not reachable'); } },
  };
});

vi.mock('child_process', () => {
  const mod = { spawn: spawnStub, execFile: vi.fn(), execFileSync: vi.fn(), execSync: vi.fn() };
  return { ...mod, default: mod };
});
vi.mock('@/lib/bot/browser-cleanup', () => ({
  ensureProfileFreeForLaunch: vi.fn(async () => {}),
  detectBrowserBin: () => '/usr/bin/chromium',
  killOrphanedChromium: vi.fn(),
  cleanBrowserProfile: vi.fn(),
}));
vi.mock('@/lib/browser/cdp', async (orig) => ({ ...(await orig<typeof import('@/lib/browser/cdp')>()), waitForCdp: () => cdp.waitForCdp() }));
vi.mock('@/lib/bot/queue', () => ({ isQueueBusy: () => false }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncKioskPort: () => undefined, isVncKioskActive: () => false }));
vi.mock('../responder', () => ({ startResponder: vi.fn(), resumeResponderNow: vi.fn() }));

import { ensureSession } from '../gateway';

let workspace: string;
let killSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'msg-cleanup-'));
  fakeProc.current = null;
  killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
});

afterEach(() => {
  killSpy.mockRestore();
  fs.rmSync(workspace, { recursive: true, force: true });
});

describe('ensureSession after a failed login', () => {
  // A leftover headless Chromium holds the shared profile lock and blocks the VNC login.
  // SIGTERM goes to the browser main process only: its helpers (renderer, network service, …) exit at once
  // on SIGTERM and would take the cookie store down before the main process has written it.
  it('asks the Chromium MAIN process to exit, not the whole process group', async () => {
    await expect(ensureSession(workspace)).rejects.toThrow('CDP not reachable');
    expect(fakeProc.current).not.toBeNull();
    expect(killSpy).toHaveBeenCalledWith(424242, 'SIGTERM');
    expect(killSpy).not.toHaveBeenCalledWith(-424242, 'SIGTERM');
  });

  // One that ignores SIGTERM is killed hard afterwards, together with its helpers (the group), after 3 s.
  it('escalates to SIGKILL of the group when the process ignores SIGTERM', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await expect(ensureSession(workspace)).rejects.toThrow('CDP not reachable');
      expect(killSpy).not.toHaveBeenCalledWith(-424242, 'SIGKILL');
      await vi.advanceTimersByTimeAsync(2900);
      expect(killSpy).not.toHaveBeenCalledWith(-424242, 'SIGKILL');
      await vi.advanceTimersByTimeAsync(200);
      expect(killSpy).toHaveBeenCalledWith(-424242, 'SIGKILL');
    } finally {
      vi.useRealTimers();
    }
  });

  // The timer must not fire blindly later (the group id could belong to something else by then).
  it('sweeps leftover helpers once when the main process has exited, and does not fire again later', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await expect(ensureSession(workspace)).rejects.toThrow('CDP not reachable');
      fakeProc.current!.emit('exit', 0, null);
      const sweeps = () => killSpy.mock.calls.filter((c: unknown[]) => c[0] === -424242 && c[1] === 'SIGKILL').length;
      expect(sweeps()).toBe(1);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(sweeps()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
