// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const {
  mockSpawnFn,
  mockExecFileSyncFn,
  mockWaitForCdpFn,
  mockEnsureProfileFreeForLaunchFn,
  mockWriteVncTokenFn,
  mockRemoveVncTokenFn,
  mockClearVncTokenFn,
  mockVncTokenFn,
  mockReleaseVncSlotFn,
  mockAcquireBrowserLockFn,
  mockReleaseBrowserLockFn,
} = vi.hoisted(() => ({
  mockSpawnFn: vi.fn(),
  mockExecFileSyncFn: vi.fn(),
  mockWaitForCdpFn: vi.fn().mockResolvedValue(undefined),
  mockEnsureProfileFreeForLaunchFn: vi.fn().mockResolvedValue(true),
  mockWriteVncTokenFn: vi.fn(),
  mockRemoveVncTokenFn: vi.fn(),
  mockClearVncTokenFn: vi.fn(),
  mockVncTokenFn: vi.fn((ws: string) => `token-${ws.replace(/\//g, '-')}`),
  mockReleaseVncSlotFn: vi.fn(),
  mockAcquireBrowserLockFn: vi.fn().mockReturnValue(true),
  mockReleaseBrowserLockFn: vi.fn(),
}));

vi.mock('child_process', () => ({
  spawn: mockSpawnFn,
  execFileSync: mockExecFileSyncFn,
  execSync: vi.fn(),
}));

vi.mock('fs', () => ({
  mkdirSync: vi.fn(),
  // The X11 socket "exists" so waitForXServer resolves immediately; everything else
  // (Chromium Preferences seeding, stale lock/socket cleanup) reports absent.
  existsSync: vi.fn((p: string) => String(p).includes('/tmp/.X11-unix/X')),
  readFileSync: vi.fn(() => '{}'),
  writeFileSync: vi.fn(),
  unlinkSync: vi.fn(),
}));

const { mockCdpHttpGetFn } = vi.hoisted(() => ({ mockCdpHttpGetFn: vi.fn() }));
vi.mock('@/lib/browser/cdp', () => ({
  waitForCdp: mockWaitForCdpFn,
  openOnlyTab: vi.fn().mockResolvedValue(undefined),
  sleep: vi.fn().mockResolvedValue(undefined),
  cdpHttpGet: mockCdpHttpGetFn,
}));

const { mockClearSessionRestoreFilesFn, mockWatchLoginLoopFn, mockResetLoginAfterLoopFn } = vi.hoisted(() => ({
  mockClearSessionRestoreFilesFn: vi.fn(),
  mockWatchLoginLoopFn: vi.fn(),
  mockResetLoginAfterLoopFn: vi.fn(),
}));
vi.mock('@/lib/bot/browser-cleanup', () => ({
  ensureProfileFreeForLaunch: mockEnsureProfileFreeForLaunchFn,
  clearSessionRestoreFiles: mockClearSessionRestoreFilesFn,
}));
vi.mock('@/lib/browser/login-loop', () => ({
  watchLoginLoop: mockWatchLoginLoopFn,
  resetLoginAfterLoop: mockResetLoginAfterLoopFn,
  LoginLoopDetector: class { resetNavigations = vi.fn(); },
}));

vi.mock('@/lib/vnc/tokens', () => ({
  vncToken: mockVncTokenFn,
  writeVncToken: mockWriteVncTokenFn,
  removeVncToken: mockRemoveVncTokenFn,
  clearVncToken: mockClearVncTokenFn,
  purgeVncTokens: vi.fn(),
}));

vi.mock('@/lib/bot/browser-lock', () => ({
  acquireBrowserLock: mockAcquireBrowserLockFn,
  releaseBrowserLock: mockReleaseBrowserLockFn,
}));

vi.mock('@/lib/vnc/ports', () => ({
  // Always return the first slot for simplicity; port arithmetic then gives cdpPort 9300
  allocateVncSlot: vi.fn(() => ({ display: 90, rfbPort: 5990 })),
  releaseVncSlot: mockReleaseVncSlotFn,
  getVncSlot: vi.fn(() => undefined),
  vncSessionCount: vi.fn(() => 0),
  MAX_VNC_SESSIONS: 25,
  DISPLAY_START: 90,
}));

const { mockJobRunningFn, mockReadConfigFn, mockRestartAllBrowserlessFn, mockRunsOnDisplayFn } = vi.hoisted(() => ({
  mockJobRunningFn: vi.fn(() => false),
  mockReadConfigFn: vi.fn(() => ({})),
  mockRestartAllBrowserlessFn: vi.fn(),
  mockRunsOnDisplayFn: vi.fn(() => false),
}));
vi.mock('@/lib/bot/jobs', () => ({ isWorkspaceJobRunning: mockJobRunningFn }));
vi.mock('@/lib/yaml/config', () => ({ readMergedConfig: mockReadConfigFn }));
vi.mock('@/lib/bot/browser-mode', () => ({ resolveBrowserMode: () => 'auto', runsOnVncDisplay: mockRunsOnDisplayFn }));

const { mockAdoptVncSessionFn } = vi.hoisted(() => ({ mockAdoptVncSessionFn: vi.fn() }));
vi.mock('@/lib/messaging/gateway', () => ({
  adoptVncSession: mockAdoptVncSessionFn,
  restartAllBrowserless: mockRestartAllBrowserlessFn,
}));

const { mockRetryDeferredSyncFn } = vi.hoisted(() => ({ mockRetryDeferredSyncFn: vi.fn() }));
vi.mock('@/lib/stats/live-sync', () => ({ retryDeferredSync: mockRetryDeferredSyncFn }));

import { startVncLogin, stopVncLogin, getVncSession, ensureDesktopGeometry, startVncDisplay, stopVncKiosk, getVncKioskPort, isVncKioskActive, VNC_IDLE_MS } from '../lifecycle';
import { getLoginLoop, clearLoginLoop, setLoginLoop } from '../loop-state';
import { existsSync } from 'fs';
import { EventEmitter } from 'events';
import { openOnlyTab } from '@/lib/browser/cdp';

// Chromium exits by itself on the next tick after SIGTERM unless its pid is held (a test then decides when).
const heldExit = new Set<number>();

function makeFakeProc(pid: number) {
  const proc = new EventEmitter() as EventEmitter & { pid: number };
  proc.pid = pid;
  const once = proc.once.bind(proc);
  proc.once = ((event: string, cb: (...args: unknown[]) => void) => {
    once(event, cb);
    if (event === 'exit' && !heldExit.has(pid)) setTimeout(() => proc.emit('exit', 0, null), 0);
    return proc;
  }) as typeof proc.once;
  return proc;
}

beforeEach(() => {
  vi.clearAllMocks();
  heldExit.clear();

  // Re-apply default implementations after clearAllMocks
  mockWaitForCdpFn.mockResolvedValue(undefined);
  mockVncTokenFn.mockImplementation((ws: string) => `token-${ws.replace(/\//g, '-')}`);
  mockEnsureProfileFreeForLaunchFn.mockResolvedValue(true);
  mockWatchLoginLoopFn.mockReset().mockImplementation(() => vi.fn());
  mockResetLoginAfterLoopFn.mockReset().mockResolvedValue('reset');
  clearLoginLoop('/ws');
  mockAcquireBrowserLockFn.mockReturnValue(true);
  mockReleaseBrowserLockFn.mockImplementation(() => undefined);
  let callCount = 0;
  mockSpawnFn.mockImplementation(() => makeFakeProc(1000 + callCount++));

  // Reset the globalThis vnc session map
  const g = globalThis as unknown as {
    __vncSessions?: Map<string, unknown>;
    __vncStarting?: Map<string, unknown>;
  };
  if (g.__vncSessions) g.__vncSessions.clear();
  if (g.__vncStarting) g.__vncStarting.clear();
  const gr = globalThis as unknown as { __vncReaper?: NodeJS.Timeout };
  clearInterval(gr.__vncReaper);
  gr.__vncReaper = undefined;
  mockJobRunningFn.mockReturnValue(false);
  mockRunsOnDisplayFn.mockReturnValue(false);
  mockRestartAllBrowserlessFn.mockResolvedValue(undefined);
  mockRetryDeferredSyncFn.mockReset();

  // Reset the globalThis vnc slot maps (ports.ts state)
  const gp = globalThis as unknown as {
    __vncSlots?: Map<string, number>;
    __vncFree?: number[];
    __vncCounter?: number;
  };
  if (gp.__vncSlots) gp.__vncSlots.clear();
  if (gp.__vncFree) gp.__vncFree.length = 0;
  if (gp.__vncCounter !== undefined) gp.__vncCounter = 90;
});

describe('startVncLogin', () => {
  it('ensures the profile is free before launching the VNC browser', async () => {
    await startVncLogin('/ws');
    expect(mockEnsureProfileFreeForLaunchFn).toHaveBeenCalledOnce();
    expect(mockEnsureProfileFreeForLaunchFn).toHaveBeenCalledWith('/ws');
  });

  it('spawns Xvnc with correct display, rfbPort, and loopback flag', async () => {
    await startVncLogin('/ws');
    // freeXDisplay uses execFileSync (not spawn), so spawn calls are: [0] Xvnc, [1] wm, [2] Chromium
    const xvncCall = mockSpawnFn.mock.calls[0];
    expect(xvncCall[0]).toBe('Xvnc');
    const args = xvncCall[1] as string[];
    expect(args).toContain(':90');
    expect(args).toContain('-rfbport');
    expect(args[args.indexOf('-rfbport') + 1]).toBe('5990');
    // Xvnc must bind loopback only so the RFB port is not reachable off-host
    expect(args).toContain('-localhost');
    expect(args[args.indexOf('-localhost') + 1]).toBe('yes');
    expect(xvncCall[2]).toMatchObject({ detached: true, stdio: 'ignore' });
  });

  it('spawns chromium with correct kiosk args', async () => {
    await startVncLogin('/ws');
    // spawn calls: [0] Xvnc, [1] window manager (sh -c matchbox), [2] Chromium
    const chromiumCall = mockSpawnFn.mock.calls[2];
    const args = chromiumCall[1] as string[];
    expect(args).toContain('--kiosk');
    expect(args).toContain('--remote-debugging-port=9300');
    expect(args).toContain('--user-data-dir=/ws/.temp/browser-profile');
    expect(args).toContain('about:blank');
    expect(args).not.toContain('https://www.kleinanzeigen.de/m-einloggen-sso.html');
    expect(chromiumCall[2]).toMatchObject({ detached: true, stdio: 'ignore' });
    expect((chromiumCall[2] as Record<string, unknown>).env).toMatchObject({ DISPLAY: ':90' });
  });

  it('writes the VNC token', async () => {
    await startVncLogin('/ws');
    expect(mockWriteVncTokenFn).toHaveBeenCalledOnce();
    expect(mockWriteVncTokenFn).toHaveBeenCalledWith(expect.any(String), 5990);
  });

  it('returns session with status ready and correct slot values', async () => {
    const session = await startVncLogin('/ws');
    expect(session.status).toBe('ready');
    expect(session.display).toBe(90);
    expect(session.rfbPort).toBe(5990);
    expect(session.cdpPort).toBe(9300);
    expect(session.workspace).toBe('/ws');
    expect(session.token).toBeTruthy();
  });

  it('is idempotent — calling twice does not spawn again', async () => {
    await startVncLogin('/ws');
    await startVncLogin('/ws');
    // spawn called 3 times total: Xvnc + window manager + Chromium (second call returns cached session)
    expect(mockSpawnFn).toHaveBeenCalledTimes(3);
  });

  it('concurrent calls — only one Xvnc + one Chromium are spawned', async () => {
    // Both promises start before either settles; the second must reuse the in-flight promise
    const [s1, s2] = await Promise.all([startVncLogin('/ws'), startVncLogin('/ws')]);
    // Xvnc + window manager + Chromium = 3 total
    expect(mockSpawnFn).toHaveBeenCalledTimes(3);
    expect(s1).toBe(s2);
  });

  it('sets status to error and rethrows when waitForCdp fails', async () => {
    mockWaitForCdpFn.mockRejectedValueOnce(new Error('cdp timeout'));
    await expect(startVncLogin('/ws')).rejects.toThrow('cdp timeout');
    // Session should be cleaned up
    expect(getVncSession('/ws')).toBeUndefined();
  });

  it('throws when the bot lock is active for the workspace', async () => {
    // acquireBrowserLock returns false when the 'bot' owner holds the lock
    mockAcquireBrowserLockFn.mockReturnValue(false);
    await expect(startVncLogin('/ws')).rejects.toThrow('Der Bot läuft gerade');
    mockAcquireBrowserLockFn.mockReturnValue(false);
    await expect(startVncLogin('/ws')).rejects.toMatchObject({ statusCode: 409 });
    // Must NOT have spawned anything
    expect(mockSpawnFn).not.toHaveBeenCalled();
  });

  it('refuses with a 503 ApiError and the German text when the session cap is reached', async () => {
    const { vncSessionCount } = await import('@/lib/vnc/ports');
    vi.mocked(vncSessionCount).mockReturnValueOnce(25);
    await expect(startVncLogin('/ws')).rejects.toMatchObject({
      statusCode: 503,
      message: expect.stringContaining('Maximale Anzahl gleichzeitiger Browser-Sitzungen (25)'),
    });
    expect(mockSpawnFn).not.toHaveBeenCalled();
  });

  it('acquires the vnc lock on successful start', async () => {
    await startVncLogin('/ws');
    expect(mockAcquireBrowserLockFn).toHaveBeenCalledWith('/ws', 'vnc');
  });

  it('releases the vnc lock when waitForCdp fails', async () => {
    mockWaitForCdpFn.mockRejectedValueOnce(new Error('cdp timeout'));
    await expect(startVncLogin('/ws')).rejects.toThrow();
    expect(mockReleaseBrowserLockFn).toHaveBeenCalledWith('/ws', 'vnc');
  });

  it('releases slot + vnc lock when a prelude step throws — no half-persistent leak', async () => {
    // writeVncToken runs in the prelude, BEFORE the CDP wait. A throw there (e.g. disk full)
    // used to leak the already-acquired slot + 'vnc' lock, blocking VNC until server restart.
    mockWriteVncTokenFn.mockImplementationOnce(() => { throw new Error('disk full'); });
    await expect(startVncLogin('/ws')).rejects.toThrow('disk full');
    expect(mockReleaseVncSlotFn).toHaveBeenCalledWith('/ws');
    expect(mockReleaseBrowserLockFn).toHaveBeenCalledWith('/ws', 'vnc');
    expect(getVncSession('/ws')).toBeUndefined();
  });

  it('reports a missing VNC stack as a 503 ApiError with the German install hint', async () => {
    const isX11Socket = (p: unknown) => String(p).includes('/tmp/.X11-unix/X');
    vi.mocked(existsSync).mockImplementation(() => false);
    mockSpawnFn.mockImplementationOnce(() => {
      const proc = makeFakeProc(2000);
      queueMicrotask(() => proc.emit('error', Object.assign(new Error('spawn Xvnc ENOENT'), { code: 'ENOENT' })));
      return proc;
    });
    try {
      await expect(startVncLogin('/ws')).rejects.toMatchObject({
        statusCode: 503,
        message: expect.stringContaining('Ist der VNC-Stack (Xvnc, Chromium) installiert?'),
      });
    } finally {
      vi.mocked(existsSync).mockImplementation(isX11Socket);
    }
  });

  it('reports an unreachable Chromium DevTools endpoint as a 503 ApiError', async () => {
    mockWaitForCdpFn.mockRejectedValueOnce(new Error('Chromium CDP nicht erreichbar'));
    await expect(startVncLogin('/ws')).rejects.toMatchObject({ statusCode: 503, message: 'Chromium CDP nicht erreichbar' });
  });
});

describe('kiosk login loop self-heal', () => {
  const lastWatch = () => {
    const call = mockWatchLoginLoopFn.mock.calls.at(-1)!;
    return { port: call[0] as number, fire: call[1] as (reason: string) => Promise<void> | void };
  };

  // The tab list of the previous run would reopen stale login pages (a dead-end `state`).
  it('drops the restored tab list and the old tabs, and opens the start page in its own tab', async () => {
    await startVncLogin('/ws');
    expect(mockClearSessionRestoreFilesFn).toHaveBeenCalledWith('/ws');
    // Chromium starts blank; the start tab is opened (and the others closed) once CDP is up — identified by
    // target id, because the start page redirects away from its own URL within moments.
    expect(vi.mocked(openOnlyTab)).toHaveBeenCalledWith(9300, 'https://www.kleinanzeigen.de/m-einloggen-sso.html');
  });

  it('watches the kiosk and, on a first loop, resets the login once and reloads the start page', async () => {
    await startVncLogin('/ws');
    const { port, fire } = lastWatch();
    expect(port).toBe(9300);
    await fire('redirects');
    expect(mockResetLoginAfterLoopFn).toHaveBeenCalledWith(9300, 'https://www.kleinanzeigen.de/m-einloggen-sso.html', 'redirects');
    expect(getLoginLoop('/ws')).toBe('recovered');
    expect(mockWatchLoginLoopFn).toHaveBeenCalledTimes(2); // watching again after the reload
  });

  it('does not reset a second time: the loop is reported as stuck', async () => {
    await startVncLogin('/ws');
    await lastWatch().fire('redirects');
    mockResetLoginAfterLoopFn.mockClear();
    await lastWatch().fire('redirects');
    expect(mockResetLoginAfterLoopFn).not.toHaveBeenCalled();
    expect(getLoginLoop('/ws')).toBe('stuck');
  });

  it('leaves the login alone when the error page was no redirect loop (e.g. offline)', async () => {
    mockResetLoginAfterLoopFn.mockResolvedValue('skipped');
    await startVncLogin('/ws');
    await lastWatch().fire('error-page');
    expect(getLoginLoop('/ws')).toBeUndefined();
    expect(mockWatchLoginLoopFn).toHaveBeenCalledTimes(2);
  });

  // A lasting error page must never pull the page away over and over: one probe, then 60 s of quiet.
  it('probes an error page at most once per minute, even when the watcher reports it again', async () => {
    let now = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    mockResetLoginAfterLoopFn.mockResolvedValue('skipped');
    await startVncLogin('/ws');
    await lastWatch().fire('error-page');
    expect(mockResetLoginAfterLoopFn).toHaveBeenCalledTimes(1);
    now += 30_000;
    await lastWatch().fire('error-page');
    expect(mockResetLoginAfterLoopFn).toHaveBeenCalledTimes(1);
    now += 31_000;
    await lastWatch().fire('error-page');
    expect(mockResetLoginAfterLoopFn).toHaveBeenCalledTimes(2);
    clock.mockRestore();
  });

  // The reload after the reset failed with the redirect error again: nothing left to try, no waiting for a
  // second event — the window offers the manual reset within the same tick.
  it('reports the loop as stuck at once when the reload after the reset still loops', async () => {
    mockResetLoginAfterLoopFn.mockResolvedValue('still-looping');
    await startVncLogin('/ws');
    await lastWatch().fire('redirects');
    expect(getLoginLoop('/ws')).toBe('stuck');
  });

  // 8 navigations before the reset must not add up with one after it to a "loop".
  it('forgets the navigation history of the detector after a reset', async () => {
    await startVncLogin('/ws');
    const detector = mockWatchLoginLoopFn.mock.calls.at(-1)![2] as { detector: { resetNavigations: ReturnType<typeof vi.fn> } };
    await lastWatch().fire('redirects');
    expect(detector.detector.resetNavigations).toHaveBeenCalledTimes(1);
  });

  it('re-arms the watcher with the SAME detector, so a reported error page is not reported again while it lasts', async () => {
    await startVncLogin('/ws');
    const firstOpts = mockWatchLoginLoopFn.mock.calls.at(-1)![2] as { detector: unknown };
    await lastWatch().fire('error-page');
    const secondOpts = mockWatchLoginLoopFn.mock.calls.at(-1)![2] as { detector: unknown };
    expect(firstOpts.detector).toBeDefined();
    expect(secondOpts.detector).toBe(firstOpts.detector);
  });

  it('leaves a trace in the container log (no cookie values) when it resets and when the loop is stuck', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await startVncLogin('/ws');
    await lastWatch().fire('redirects');
    expect(warn.mock.calls.some((c) => String(c[0]).includes('Login-Schleife') && String(c[0]).includes('zurückgesetzt'))).toBe(true);
    await lastWatch().fire('redirects');
    expect(warn.mock.calls.some((c) => String(c[0]).includes('Login-Schleife') && String(c[0]).includes('besteht weiter'))).toBe(true);
    warn.mockRestore();
  });

  it('stops watching when the session ends', async () => {
    const stop = vi.fn();
    mockWatchLoginLoopFn.mockImplementation(() => stop);
    await startVncLogin('/ws');
    await stopVncLogin('/ws');
    expect(stop).toHaveBeenCalled();
  });

  it('forgets an earlier loop report when a fresh login window opens', async () => {
    setLoginLoop('/ws', 'stuck');
    await startVncLogin('/ws');
    expect(getLoginLoop('/ws')).toBeUndefined();
  });
});

// The kiosk Chromium shuts down like the messaging one: SIGTERM to its MAIN process (it flushes the cookie
// database), the group is killed after 3 s. Chromium needs its display (Xvnc) to write its cookies, so Xvnc
// and the window manager are only stopped once Chromium has exited (or the grace period is over).
describe('stopping the kiosk browser', () => {
  const CHROMIUM = 1002; // spawn order: Xvnc 1000, window manager 1001, Chromium 1002
  const termIndex = (killSpy: ReturnType<typeof vi.spyOn>, pid: number) => killSpy.mock.calls.findIndex((c: unknown[]) => c[0] === pid && c[1] === 'SIGTERM');

  it('sends SIGTERM to the Chromium main process only and kills its group after 3 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    heldExit.add(CHROMIUM);
    try {
      await startVncLogin('/ws');
      const stopping = stopVncLogin('/ws');
      await vi.advanceTimersByTimeAsync(100);
      expect(killSpy).toHaveBeenCalledWith(CHROMIUM, 'SIGTERM');
      expect(killSpy).not.toHaveBeenCalledWith(-CHROMIUM, 'SIGTERM');
      expect(killSpy).not.toHaveBeenCalledWith(-CHROMIUM, 'SIGKILL');
      await vi.advanceTimersByTimeAsync(3100);
      await stopping;
      expect(killSpy).toHaveBeenCalledWith(-CHROMIUM, 'SIGKILL');
      expect(killSpy).toHaveBeenCalledWith(-1000, 'SIGTERM'); // Xvnc is stopped after the grace period at the latest
    } finally {
      killSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('stops Xvnc and the window manager only after Chromium has exited', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    heldExit.add(CHROMIUM);
    try {
      await startVncLogin('/ws');
      const chromium = mockSpawnFn.mock.results[2].value as EventEmitter;
      const stopping = stopVncLogin('/ws');
      await vi.advanceTimersByTimeAsync(500);
      expect(termIndex(killSpy, CHROMIUM)).toBeGreaterThanOrEqual(0);
      expect(killSpy).not.toHaveBeenCalledWith(-1000, 'SIGTERM'); // Chromium still running: the display stays
      expect(killSpy).not.toHaveBeenCalledWith(-1001, 'SIGTERM');

      chromium.emit('exit', 0, null);
      await stopping;
      expect(termIndex(killSpy, -1000)).toBeGreaterThan(termIndex(killSpy, CHROMIUM));
      expect(termIndex(killSpy, -1001)).toBeGreaterThan(termIndex(killSpy, CHROMIUM));
    } finally {
      killSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe('stopVncLogin', () => {
  it('removes token, releases slot, and clears session', async () => {
    await startVncLogin('/ws');
    expect(getVncSession('/ws')).toBeDefined();

    const token = getVncSession('/ws')!.token;
    await stopVncLogin('/ws');

    expect(mockRemoveVncTokenFn).toHaveBeenCalledWith(token);
    expect(mockReleaseVncSlotFn).toHaveBeenCalledWith('/ws');
    expect(getVncSession('/ws')).toBeUndefined();
  });

  it('is a no-op when no session exists', async () => {
    await expect(stopVncLogin('/no-session')).resolves.toBeUndefined();
  });

  it('releases the vnc lock on stop', async () => {
    await startVncLogin('/ws');
    await stopVncLogin('/ws');
    expect(mockReleaseBrowserLockFn).toHaveBeenCalledWith('/ws', 'vnc');
  });

  // A login done in the VNC window must survive its teardown (messaging, paused auto-responder).
  it('lets messaging take over the session before the VNC browser is killed', async () => {
    await startVncLogin('/ws');
    mockCdpHttpGetFn.mockResolvedValue([{ type: 'page', url: 'https://www.kleinanzeigen.de/m-meine-anzeigen.html' }]);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    let killedBeforeAdopt = true;
    mockAdoptVncSessionFn.mockImplementation(async () => { killedBeforeAdopt = killSpy.mock.calls.length > 0; });
    try {
      await stopVncLogin('/ws');
    } finally {
      killSpy.mockRestore();
    }
    expect(mockAdoptVncSessionFn).toHaveBeenCalledWith('/ws');
    expect(killedBeforeAdopt).toBe(false);
  });

  // A bot job taking over the profile must not wait for a session that has nothing to give.
  it('skips the takeover when the VNC browser is not logged in, and a failing takeover never blocks teardown', async () => {
    await startVncLogin('/ws');
    mockCdpHttpGetFn.mockResolvedValue([{ type: 'page', url: 'https://login.kleinanzeigen.de/u/login' }]);
    await stopVncLogin('/ws');
    expect(mockAdoptVncSessionFn).not.toHaveBeenCalled();

    await startVncLogin('/ws');
    mockCdpHttpGetFn.mockResolvedValue([{ type: 'page', url: 'https://www.kleinanzeigen.de/m-meine-anzeigen.html' }]);
    mockAdoptVncSessionFn.mockRejectedValueOnce(new Error('adoption failed'));
    await stopVncLogin('/ws');
    expect(getVncSession('/ws')).toBeUndefined();
  });

  // The browser is free again: syncs that found it busy are repeated (after messaging took its browser back).
  it('repeats the deferred syncs after messaging restarted, and warns when that fails', async () => {
    const order: string[] = [];
    mockRestartAllBrowserlessFn.mockImplementationOnce(async () => { order.push('restart'); });
    mockRetryDeferredSyncFn.mockImplementationOnce(() => { order.push('retry'); });
    await startVncLogin('/ws');
    await stopVncLogin('/ws');
    await vi.waitFor(() => expect(order).toEqual(['restart', 'retry']));

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockRetryDeferredSyncFn.mockImplementationOnce(() => { throw new Error('sync broke'); });
    await startVncLogin('/ws');
    await stopVncLogin('/ws');
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('[browser] deferred sync retry failed:', expect.any(Error)));
    warn.mockRestore();
  });
});

describe('getVncSession', () => {
  it('returns undefined for unknown workspace', () => {
    expect(getVncSession('/unknown')).toBeUndefined();
  });

  it('returns session after startVncLogin', async () => {
    await startVncLogin('/ws');
    const session = getVncSession('/ws');
    expect(session).toBeDefined();
    expect(session!.workspace).toBe('/ws');
  });
});

describe('ensureDesktopGeometry', () => {
  const xrandrCalls = () => mockExecFileSyncFn.mock.calls as unknown as Array<[string, string[]]>;

  it('resizes a shrunken framebuffer back to desktop width', async () => {
    mockExecFileSyncFn.mockImplementation((cmd: string) =>
      cmd === 'xrandr' && xrandrCalls().length === 1 ? 'Screen 0: minimum 320 x 240, current 510 x 760, maximum 2560 x 1600' : '');
    await ensureDesktopGeometry(90);
    const calls = xrandrCalls();
    expect(calls[0][1]).toContain('--current');
    expect(calls[1][1]).toEqual(expect.arrayContaining(['-s', '1280x800']));
  });

  it('keeps a desktop-sized framebuffer untouched', async () => {
    mockExecFileSyncFn.mockClear();
    mockExecFileSyncFn.mockImplementation(() => 'Screen 0: minimum 320 x 240, current 1280 x 800, maximum 2560 x 1600');
    await ensureDesktopGeometry(90);
    expect(mockExecFileSyncFn).toHaveBeenCalledTimes(1);
  });

  it('never throws when xrandr is missing', async () => {
    mockExecFileSyncFn.mockClear();
    mockExecFileSyncFn.mockImplementation(() => { const e = new Error('spawnSync xrandr ENOENT'); throw e; });
    await expect(ensureDesktopGeometry(90)).resolves.toBeUndefined();
  });
});

// Visible bot runs launch their OWN browser on the VNC display; the kiosk (login) browser must
// make room, while the display (and the noVNC viewer on it) stays up.
describe('display for visible bot runs', () => {
  const spawnedCommands = () => mockSpawnFn.mock.calls.map(c => String(c[0]));

  it('startVncDisplay brings up Xvnc + window manager only: no kiosk, no vnc lock, no profile cleanup', async () => {
    const session = await startVncDisplay('/ws');
    expect(session.status).toBe('ready');
    expect(session.display).toBe(90);
    expect(spawnedCommands()).toEqual(['Xvnc', 'sh']);
    expect(mockWriteVncTokenFn).toHaveBeenCalledWith(expect.any(String), 5990);
    expect(mockAcquireBrowserLockFn).not.toHaveBeenCalled();
    expect(mockEnsureProfileFreeForLaunchFn).not.toHaveBeenCalled();
    expect(getVncKioskPort('/ws')).toBeUndefined();
  });

  it('startVncLogin on an existing display only adds the kiosk browser', async () => {
    await startVncDisplay('/ws');
    await startVncLogin('/ws');
    expect(spawnedCommands()).toEqual(['Xvnc', 'sh', 'chromium']);
    expect(mockAcquireBrowserLockFn).toHaveBeenCalledWith('/ws', 'vnc');
    expect(getVncKioskPort('/ws')).toBe(9300);
  });

  it('startVncLogin while the bot runs on the display returns the session as a viewer', async () => {
    await startVncDisplay('/ws');
    mockAcquireBrowserLockFn.mockReturnValue(false);
    const session = await startVncLogin('/ws');
    expect(session.display).toBe(90);
    expect(spawnedCommands()).toEqual(['Xvnc', 'sh']);
    expect(getVncKioskPort('/ws')).toBeUndefined();
  });

  it('stopVncKiosk hands the login to messaging, kills only the kiosk and keeps the display', async () => {
    await startVncLogin('/ws');
    mockCdpHttpGetFn.mockResolvedValue([{ type: 'page', url: 'https://www.kleinanzeigen.de/m-meine-anzeigen.html' }]);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    try {
      await stopVncKiosk('/ws');
      // spawn order: Xvnc 1000, wm 1001, kiosk 1002: SIGTERM to the kiosk main process, then (it exited) one sweep of its group; the display is untouched
      expect(killSpy.mock.calls.map(c => c[0])).toEqual([1002, -1002]);
    } finally {
      killSpy.mockRestore();
    }
    expect(mockAdoptVncSessionFn).toHaveBeenCalledWith('/ws');
    expect(mockReleaseBrowserLockFn).toHaveBeenCalledWith('/ws', 'vnc');
    expect(getVncSession('/ws')?.status).toBe('ready');
    expect(getVncKioskPort('/ws')).toBeUndefined();
    expect(mockReleaseVncSlotFn).not.toHaveBeenCalled();
  });

  it('stopVncKiosk is a no-op without a session or kiosk', async () => {
    await expect(stopVncKiosk('/none')).resolves.toBeUndefined();
    await startVncDisplay('/ws');
    await stopVncKiosk('/ws');
    expect(mockReleaseBrowserLockFn).not.toHaveBeenCalled();
  });

  // The kiosk owns the profile from its spawn on, while its CDP port is still unpublished.
  it('isVncKioskActive is true while the kiosk is starting and false for a display-only session', async () => {
    let finishCdp: () => void = () => {};
    mockWaitForCdpFn.mockImplementationOnce(() => new Promise<void>((resolve) => { finishCdp = resolve; }));
    const starting = startVncLogin('/ws');
    await vi.waitFor(() => expect(isVncKioskActive('/ws')).toBe(true));
    expect(getVncKioskPort('/ws')).toBeUndefined();
    finishCdp();
    await starting;
    expect(getVncKioskPort('/ws')).toBe(9300);

    await startVncDisplay('/other');
    expect(isVncKioskActive('/other')).toBe(false);
    expect(isVncKioskActive('/none')).toBe(false);
  });

  it('stopVncLogin after a display-only start tears down Xvnc and window manager', async () => {
    await startVncDisplay('/ws');
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    try {
      await stopVncLogin('/ws');
      expect(killSpy.mock.calls.map(c => c[0])).toEqual([-1000, -1001]);
    } finally {
      killSpy.mockRestore();
    }
    expect(getVncSession('/ws')).toBeUndefined();
  });
});

describe('stop steps run in line with the start steps of the workspace', () => {
  // A stop that overtook a kiosk start tore the session down under a half-started browser (and a second start then
  // saw a session that was just gone).
  it('stopVncLogin waits for a kiosk start that is still running and then tears the whole session down', async () => {
    let finishCdp: () => void = () => {};
    mockWaitForCdpFn.mockImplementationOnce(() => new Promise<void>((resolve) => { finishCdp = resolve; }));
    const starting = startVncLogin('/ws');
    await vi.waitFor(() => expect(isVncKioskActive('/ws')).toBe(true));
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    try {
      const stopping = stopVncLogin('/ws');
      for (let i = 0; i < 20; i++) await Promise.resolve(); // let a stop that does not wait run as far as it would
      expect(killSpy).not.toHaveBeenCalled(); // not before the start is through
      expect(getVncSession('/ws')).toBeDefined();
      finishCdp();
      await starting;
      await stopping;
      expect(killSpy).toHaveBeenCalled();
    } finally {
      killSpy.mockRestore();
    }
    expect(getVncSession('/ws')).toBeUndefined();
  });

  it('two stops in a row tear the session down once', async () => {
    await startVncLogin('/ws');
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    try {
      await Promise.all([stopVncLogin('/ws'), stopVncLogin('/ws')]);
      expect(mockReleaseVncSlotFn).toHaveBeenCalledTimes(1);
    } finally {
      killSpy.mockRestore();
    }
  });

  it('stopVncKiosk stops the loop watcher before it hands the login over and stops the browser', async () => {
    const events: string[] = [];
    mockWatchLoginLoopFn.mockImplementation(() => () => { events.push('watcher stopped'); });
    await startVncLogin('/ws');
    mockAdoptVncSessionFn.mockImplementation(async () => { events.push('login handed over'); });
    mockCdpHttpGetFn.mockResolvedValue([{ type: 'page', url: 'https://www.kleinanzeigen.de/m-meine-anzeigen.html' }]);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => { events.push('browser killed'); return true; });
    try {
      await stopVncKiosk('/ws');
    } finally {
      killSpy.mockRestore();
    }
    expect(events.slice(0, 3)).toEqual(['watcher stopped', 'login handed over', 'browser killed']);
  });
});

// A kiosk nobody polls any more (tab closed, login adopted elsewhere) must not hold the profile for good.
describe('idle kiosk reaper', () => {
  const settle = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  async function startUnderFakeTimers() {
    vi.useFakeTimers();
    const starting = startVncLogin('/ws');
    await settle(10);
    await starting;
  }

  afterEach(() => { vi.useRealTimers(); });

  it('kiosk without heartbeat is stopped after VNC_IDLE_MS without any request', async () => {
    await startUnderFakeTimers();
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    try {
      await settle(VNC_IDLE_MS - 120_000);
      expect(getVncSession('/ws')).toBeDefined();
      await settle(240_000);
      expect(getVncSession('/ws')).toBeUndefined();
      expect(mockRestartAllBrowserlessFn).toHaveBeenCalled();
    } finally {
      killSpy.mockRestore();
    }
  });

  it('not in visible mode', async () => {
    mockRunsOnDisplayFn.mockReturnValue(true);
    await startUnderFakeTimers();
    await settle(VNC_IDLE_MS + 120_000);
    expect(getVncSession('/ws')).toBeDefined();
  });

  it('not while a job of the workspace runs', async () => {
    mockJobRunningFn.mockReturnValue(true);
    await startUnderFakeTimers();
    await settle(VNC_IDLE_MS + 120_000);
    expect(getVncSession('/ws')).toBeDefined();
    expect(mockJobRunningFn).toHaveBeenCalledWith('/ws');
  });

  it('is armed once, however many sessions start', async () => {
    vi.useFakeTimers();
    const starting = Promise.all([startVncLogin('/ws'), startVncLogin('/ws2')]);
    await settle(10);
    await starting;
    expect(vi.getTimerCount()).toBe(1);
  });

  it('hands the freed browser to the deferred syncs and logs the close at info level', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    await startUnderFakeTimers();
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
    try {
      await settle(VNC_IDLE_MS + 120_000);
      await settle(10);
      expect(mockRetryDeferredSyncFn).toHaveBeenCalledTimes(1);
      expect(info).toHaveBeenCalledWith('[vnc] login window closed after idle: ws');
    } finally {
      killSpy.mockRestore();
      info.mockRestore();
    }
  });
});
