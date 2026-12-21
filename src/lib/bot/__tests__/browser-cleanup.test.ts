// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('child_process', () => ({
  execFile: vi.fn(),
  execFileSync: vi.fn(),
}));

import { execFile } from 'child_process';
import { TERM_GRACE_MS, getProfileHolderPids, waitForProfileFree, cleanBrowserProfile, cleanStaleLocks, killOrphanedChromium, ensureProfileFreeForLaunch, resetKleinanzeigenLoginFiles, clearSessionRestoreFiles } from '../browser-cleanup';

const mockExecFile = vi.mocked(execFile);

// The profile lookup uses the async execFile with a hand-rolled Promise wrapper; these helpers drive its callback cb(err, stdout, stderr).
// A non-zero exit gives `.code` = exit code, a missing binary `.code = 'ENOENT'`, a timeout no numeric code. findProfilePids trusts
// code 1 (or ENOENT) as "no match / assume free" and everything else as undetermined (null).
type ExecFileCb = (err: Error | null, stdout: string, stderr: string) => void;
function drivePgrep(next: () => { out?: string; err?: Error }): void {
  mockExecFile.mockImplementation(((_file: string, _args: string[], _opts: object, cb: ExecFileCb) => {
    const r = next();
    if (r.err) cb(r.err, '', '');
    else cb(null, r.out ?? '', '');
  }) as unknown as typeof execFile);
}
function pgrepReturns(stdout: string): void { drivePgrep(() => ({ out: stdout })); }
function pgrepThrows(err: Error): void { drivePgrep(() => ({ err })); }
function pgrepExit1(): Error {
  return Object.assign(new Error('Command failed'), { code: 1 });
}
function pgrepUndetermined(): Error {
  // No numeric `.code` — mimics a timeout (execFile sets killed/signal, not a numeric code).
  return Object.assign(new Error('ETIMEDOUT'), { killed: true, signal: 'SIGTERM' });
}

// Load-bearing under CI runner load: a failed assertion must not leak the process.kill spy or a
// fake-timer poll loop into the next test — one red test cascaded into 10 (staging CI, 2026-12-06).
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('cleanBrowserProfile', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-test-'));
    const profileDir = path.join(tmpDir, '.temp', 'browser-profile');
    fs.mkdirSync(profileDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('removes SingletonLock, SingletonSocket, DevToolsActivePort, SingletonCookie', () => {
    const profileDir = path.join(tmpDir, '.temp', 'browser-profile');
    const lockFiles = ['SingletonLock', 'SingletonSocket', 'DevToolsActivePort', 'SingletonCookie'];
    for (const f of lockFiles) {
      fs.writeFileSync(path.join(profileDir, f), 'stale');
    }

    cleanBrowserProfile(tmpDir);

    for (const f of lockFiles) {
      expect(fs.existsSync(path.join(profileDir, f))).toBe(false);
    }
  });

  it('removes session-restore files that trigger headless-unsafe restore mode after crash', () => {
    const profileDir = path.join(tmpDir, '.temp', 'browser-profile');
    const defaultDir = path.join(profileDir, 'Default');
    fs.mkdirSync(defaultDir, { recursive: true });
    const sessionFiles = ['Current Session', 'Current Tabs', 'Last Session', 'Last Tabs'];
    for (const f of sessionFiles) {
      fs.writeFileSync(path.join(defaultDir, f), 'session-data');
    }

    cleanBrowserProfile(tmpDir);

    for (const f of sessionFiles) {
      expect(fs.existsSync(path.join(defaultDir, f))).toBe(false);
    }
  });

  it('does not throw when files are already missing (ENOENT)', () => {
    // Profile dir exists but files don't
    expect(() => cleanBrowserProfile(tmpDir)).not.toThrow();
  });

  it('removes cache directories recursively (Default/GPUCache, Default/Cache, etc.)', () => {
    const profileDir = path.join(tmpDir, '.temp', 'browser-profile');
    const cacheDirs = ['Default/GPUCache', 'Default/Cache', 'Default/Code Cache', 'Default/DawnCache'];
    for (const dir of cacheDirs) {
      const full = path.join(profileDir, dir);
      fs.mkdirSync(full, { recursive: true });
      fs.writeFileSync(path.join(full, 'data.bin'), 'cache');
    }

    cleanBrowserProfile(tmpDir);

    for (const dir of cacheDirs) {
      expect(fs.existsSync(path.join(profileDir, dir))).toBe(false);
    }
  });

  it('preserves files outside the stale list (e.g. Cookies)', () => {
    const profileDir = path.join(tmpDir, '.temp', 'browser-profile');
    const defaultDir = path.join(profileDir, 'Default');
    fs.mkdirSync(defaultDir, { recursive: true });
    fs.writeFileSync(path.join(defaultDir, 'Cookies'), 'auth-data');

    cleanBrowserProfile(tmpDir);

    expect(fs.existsSync(path.join(defaultDir, 'Cookies'))).toBe(true);
  });
});

describe('clearSessionRestoreFiles', () => {
  it('removes the tab-restore files only; cookies and everything else stay', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-test-'));
    const def = path.join(tmp, '.temp', 'browser-profile', 'Default');
    fs.mkdirSync(def, { recursive: true });
    for (const f of ['Current Session', 'Current Tabs', 'Last Session', 'Last Tabs', 'Cookies', 'Preferences']) fs.writeFileSync(path.join(def, f), 'x');

    clearSessionRestoreFiles(tmp);

    for (const f of ['Current Session', 'Current Tabs', 'Last Session', 'Last Tabs']) expect(fs.existsSync(path.join(def, f))).toBe(false);
    expect(fs.existsSync(path.join(def, 'Cookies'))).toBe(true);
    expect(fs.existsSync(path.join(def, 'Preferences'))).toBe(true);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('also removes the Default/Sessions folder of current Chromium', () => {
    const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-sessions-'));
    const sessions = path.join(tmp2, '.temp', 'browser-profile', 'Default', 'Sessions');
    fs.mkdirSync(sessions, { recursive: true });
    fs.writeFileSync(path.join(sessions, 'Tabs_1'), 'x');
    fs.writeFileSync(path.join(tmp2, '.temp', 'browser-profile', 'Default', 'Cookies'), 'x');

    clearSessionRestoreFiles(tmp2);

    expect(fs.existsSync(sessions)).toBe(false);
    expect(fs.existsSync(path.join(tmp2, '.temp', 'browser-profile', 'Default', 'Cookies'))).toBe(true);
    fs.rmSync(tmp2, { recursive: true, force: true });
  });
});

// "Kleinanzeigen-Login zurücksetzen": the saved session and the browser's login state go, the profile stays.
describe('resetKleinanzeigenLoginFiles', () => {
  let tmp: string;
  let profile: string;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-test-'));
    profile = path.join(tmp, '.temp', 'browser-profile');
    fs.mkdirSync(path.join(profile, 'Default', 'Network'), { recursive: true });
    fs.mkdirSync(path.join(profile, 'Default', 'Local Storage', 'leveldb'), { recursive: true });
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  it('deletes the saved session, cookie stores (both locations), tab-restore files and web storage', () => {
    fs.writeFileSync(path.join(tmp, '.temp', 'login-session.json'), '{}');
    const gone = ['Cookies', 'Cookies-journal', 'Network/Cookies', 'Network/Cookies-journal', 'Current Session', 'Current Tabs', 'Last Session', 'Last Tabs', 'Local Storage/leveldb/000003.log'];
    for (const f of gone) {
      fs.mkdirSync(path.dirname(path.join(profile, 'Default', f)), { recursive: true });
      fs.writeFileSync(path.join(profile, 'Default', f), 'x');
    }
    fs.mkdirSync(path.join(profile, 'Default', 'Session Storage'), { recursive: true });

    resetKleinanzeigenLoginFiles(tmp);

    expect(fs.existsSync(path.join(tmp, '.temp', 'login-session.json'))).toBe(false);
    for (const f of gone) expect(fs.existsSync(path.join(profile, 'Default', f))).toBe(false);
    expect(fs.existsSync(path.join(profile, 'Default', 'Session Storage'))).toBe(false);
  });

  // Current Chromium keeps the tab list in Default/Sessions/ (Session_*, Tabs_*), not in the old file names.
  it('deletes the Default/Sessions folder of current Chromium (tab restore) as well', () => {
    const sessions = path.join(profile, 'Default', 'Sessions');
    fs.mkdirSync(sessions, { recursive: true });
    fs.writeFileSync(path.join(sessions, 'Session_13412345'), 'x');
    fs.writeFileSync(path.join(sessions, 'Tabs_13412345'), 'x');

    resetKleinanzeigenLoginFiles(tmp);

    expect(fs.existsSync(sessions)).toBe(false);
  });

  // Same set the automatic reset clears per origin (Storage.clearDataForOrigin, "all").
  it('clears IndexedDB, Service Worker and Cache Storage of the Kleinanzeigen/Auth0 origins only', () => {
    const def = path.join(profile, 'Default');
    const idb = path.join(def, 'IndexedDB');
    for (const d of ['https_login.kleinanzeigen.de_0.indexeddb.leveldb', 'https_www.kleinanzeigen.de_0.indexeddb.leveldb', 'https_example.org_0.indexeddb.leveldb']) {
      fs.mkdirSync(path.join(idb, d), { recursive: true });
    }
    fs.mkdirSync(path.join(def, 'Service Worker', 'CacheStorage'), { recursive: true });
    fs.mkdirSync(path.join(def, 'Service Worker', 'ScriptCache'), { recursive: true });

    resetKleinanzeigenLoginFiles(tmp);

    expect(fs.existsSync(path.join(idb, 'https_login.kleinanzeigen.de_0.indexeddb.leveldb'))).toBe(false);
    expect(fs.existsSync(path.join(idb, 'https_www.kleinanzeigen.de_0.indexeddb.leveldb'))).toBe(false);
    expect(fs.existsSync(path.join(idb, 'https_example.org_0.indexeddb.leveldb'))).toBe(true);
    expect(fs.existsSync(path.join(def, 'Service Worker'))).toBe(false);
  });
  it('keeps the rest of the profile (preferences, caches, extensions)', () => {
    fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), '{}');
    fs.writeFileSync(path.join(profile, 'Local State'), '{}');
    fs.mkdirSync(path.join(profile, 'Default', 'Cache'), { recursive: true });

    resetKleinanzeigenLoginFiles(tmp);

    expect(fs.existsSync(path.join(profile, 'Default', 'Preferences'))).toBe(true);
    expect(fs.existsSync(path.join(profile, 'Local State'))).toBe(true);
    expect(fs.existsSync(path.join(profile, 'Default', 'Cache'))).toBe(true);
  });

  it('does not throw on a workspace without profile or session', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'reset-empty-'));
    expect(() => resetKleinanzeigenLoginFiles(empty)).not.toThrow();
    fs.rmSync(empty, { recursive: true, force: true });
  });
});

describe('cleanStaleLocks', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-test-'));
    const profileDir = path.join(tmpDir, '.temp', 'browser-profile');
    fs.mkdirSync(profileDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('removes lock files but preserves session-restore files (warm login survives relaunch)', () => {
    const profileDir = path.join(tmpDir, '.temp', 'browser-profile');
    fs.writeFileSync(path.join(profileDir, 'SingletonLock'), 'stale');
    fs.mkdirSync(path.join(profileDir, 'Default'), { recursive: true });
    fs.writeFileSync(path.join(profileDir, 'Default', 'Current Session'), 'session');

    cleanStaleLocks(tmpDir);

    expect(fs.existsSync(path.join(profileDir, 'SingletonLock'))).toBe(false);
    expect(fs.existsSync(path.join(profileDir, 'Default', 'Current Session'))).toBe(true);
  });

  it('preserves cache dirs so Chromium can reuse V8/GPU caches', () => {
    const profileDir = path.join(tmpDir, '.temp', 'browser-profile');
    const gpuCache = path.join(profileDir, 'Default', 'GPUCache');
    fs.mkdirSync(gpuCache, { recursive: true });
    fs.writeFileSync(path.join(gpuCache, 'index'), 'shader-cache');

    cleanStaleLocks(tmpDir);

    expect(fs.existsSync(gpuCache)).toBe(true);
  });
});

describe('killOrphanedChromium', () => {
  beforeEach(() => {
    mockExecFile.mockReset();
  });

  // Chromium flushes its cookie database on SIGTERM (a SIGKILL mid-login leaves half a session behind), so holders get SIGTERM
  // and a grace period first; only the browser MAIN process does, as helpers exit at once and would take the cookie store with them.
  it('sends SIGTERM to the browser main process only, never to its helpers', async () => {
    vi.useFakeTimers();
    const alive = new Set([111, 222, 333]);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(((pid: number, sig?: string | number) => {
      if (sig === 0) { if (!alive.has(pid)) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' }); return true; }
      if (sig === 'SIGTERM' && pid === 111) alive.clear(); // main exits, helpers go with it
      return true;
    }) as typeof process.kill);
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor) => {
      const m = String(p).match(/^\/proc\/(\d+)\/cmdline$/);
      if (!m) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return m[1] === '111' ? 'chromium\0--user-data-dir=/x\0' : 'chromium\0--type=renderer\0--user-data-dir=/x\0';
    }) as typeof fs.readFileSync);
    pgrepReturns('111\n222\n333\n');

    const done = killOrphanedChromium('/workspace');
    await vi.runAllTimersAsync();
    await done;

    expect(killSpy.mock.calls.filter((c) => c[1] === 'SIGTERM')).toEqual([[111, 'SIGTERM']]);
    expect(killSpy).not.toHaveBeenCalledWith(222, 'SIGKILL');
    expect(killSpy).not.toHaveBeenCalledWith(333, 'SIGKILL');
    killSpy.mockRestore();
    readSpy.mockRestore();
    vi.useRealTimers();
  });

  it('without /proc (no way to tell the helpers) SIGTERMs only the lowest pid, the parent', async () => {
    vi.useFakeTimers();
    const alive = new Set([111, 222]);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(((pid: number, sig?: string | number) => {
      if (sig === 0) { if (!alive.has(pid)) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' }); return true; }
      if (sig === 'SIGTERM') alive.clear();
      return true;
    }) as typeof process.kill);
    // Force the "/proc unavailable" path: on a Linux runner /proc/<pid>/cmdline may be readable
    // (the pids are fake but the filesystem is real), which would leak real /proc data into the test.
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((() => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }) as typeof fs.readFileSync);
    pgrepReturns('222\n111\n');

    const done = killOrphanedChromium('/workspace');
    await vi.runAllTimersAsync();
    await done;

    expect(killSpy.mock.calls.filter((c) => c[1] === 'SIGTERM')).toEqual([[111, 'SIGTERM']]);
    killSpy.mockRestore();
    readSpy.mockRestore();
    vi.useRealTimers();
  });

  // /proc is readable and says every holder is a helper: the main process is gone already. The lowest-pid
  // guess is only for platforms that cannot tell — here it would SIGTERM a helper and kill the cookie store.
  it('sends no SIGTERM when /proc shows only helper processes (main process already gone)', async () => {
    vi.useFakeTimers();
    const alive = new Set([222, 333]);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(((pid: number, sig?: string | number) => {
      if (sig === 0) { if (!alive.has(pid)) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' }); return true; }
      if (sig === 'SIGKILL') alive.delete(pid);
      return true;
    }) as typeof process.kill);
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor) => {
      if (!/^\/proc\/\d+\/cmdline$/.test(String(p))) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return 'chromium\0--type=renderer\0--user-data-dir=/x\0';
    }) as typeof fs.readFileSync);
    pgrepReturns('222\n333\n');

    const done = killOrphanedChromium('/workspace');
    await vi.runAllTimersAsync();
    await done;

    expect(killSpy.mock.calls.filter((c) => c[1] === 'SIGTERM')).toEqual([]);
    expect(killSpy).toHaveBeenCalledWith(222, 'SIGKILL'); // leftovers are still cleaned up after the grace period
    killSpy.mockRestore();
    readSpy.mockRestore();
    vi.useRealTimers();
  });

  it('kills the survivors (main and helpers) hard once the grace period is over', async () => {
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true); // nobody dies
    // Same /proc guard as above: this tests the no-/proc fallback, which must hold on every platform.
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((() => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }) as typeof fs.readFileSync);
    pgrepReturns('111\n222\n');

    const done = killOrphanedChromium('/workspace');
    await vi.runAllTimersAsync();
    await done;

    expect(killSpy.mock.calls.filter((c) => c[1] === 'SIGTERM')).toEqual([[111, 'SIGTERM']]);
    expect(killSpy).toHaveBeenCalledWith(111, 'SIGKILL');
    expect(killSpy).toHaveBeenCalledWith(222, 'SIGKILL');
    killSpy.mockRestore();
    readSpy.mockRestore();
    vi.useRealTimers();
  });

  it('escalates to SIGKILL for a pid that survives the grace period', async () => {
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true); // never dies
    pgrepReturns('111\n');

    const done = killOrphanedChromium('/workspace');
    await vi.runAllTimersAsync();
    await done;

    expect(killSpy).toHaveBeenCalledWith(111, 'SIGTERM');
    expect(killSpy).toHaveBeenCalledWith(111, 'SIGKILL');
    killSpy.mockRestore();
    vi.useRealTimers();
  });

  it('does not call kill when pgrep returns empty output', async () => {
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true);
    pgrepReturns('');

    await killOrphanedChromium('/workspace');

    expect(killSpy).not.toHaveBeenCalled();
    killSpy.mockRestore();
  });

  it('does not throw when pgrep exits 1 (no processes found)', async () => {
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true);
    pgrepThrows(pgrepExit1());

    await expect(killOrphanedChromium('/workspace')).resolves.toBeUndefined();
    expect(killSpy).not.toHaveBeenCalled();
    killSpy.mockRestore();
  });

  it('does not kill when the lookup is undetermined (pgrep timeout / missing binary)', async () => {
    // Regression: an undetermined lookup must not be mistaken for "no processes" — but there is
    // also nothing to kill, so it is a safe no-op (waitForProfileFree keeps re-killing instead).
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true);
    pgrepThrows(pgrepUndetermined());

    await expect(killOrphanedChromium('/workspace')).resolves.toBeUndefined();
    expect(killSpy).not.toHaveBeenCalled();
    killSpy.mockRestore();
  });
});

describe('waitForProfileFree', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockExecFile.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns true after grace period when pgrep finds no processes (exit 1)', async () => {
    pgrepThrows(pgrepExit1());

    const promise = waitForProfileFree('/workspace', 5000);
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toBe(true);
    expect(mockExecFile).toHaveBeenCalledTimes(1);
    // The lookup never outlasts the caller's remaining window.
    expect(mockExecFile).toHaveBeenCalledWith(
      'pgrep',
      ['-f', 'user-data-dir=/workspace/.temp/browser-profile'],
      expect.objectContaining({ timeout: 5000 }),
      expect.any(Function),
    );
  });

  it('gives a poll lookup at most 8 s, and at least 1 s near the deadline', async () => {
    pgrepThrows(pgrepExit1());
    const long = waitForProfileFree('/workspace', 20_000);
    await vi.runAllTimersAsync();
    await long;
    expect(mockExecFile).toHaveBeenLastCalledWith('pgrep', expect.any(Array), expect.objectContaining({ timeout: 8000 }), expect.any(Function));

    mockExecFile.mockClear();
    const short = waitForProfileFree('/workspace', 300);
    await vi.runAllTimersAsync();
    await short;
    expect(mockExecFile).toHaveBeenLastCalledWith('pgrep', expect.any(Array), expect.objectContaining({ timeout: 1000 }), expect.any(Function));
  });

  it('treats a missing pgrep binary (ENOENT) as free, not undetermined', async () => {
    // A tool that is absent can never tell us more, so fall back to "assume free" instead of
    // polling to the deadline forever on hosts without pgrep.
    pgrepThrows(Object.assign(new Error('spawn pgrep ENOENT'), { code: 'ENOENT' }));

    const promise = waitForProfileFree('/workspace', 5000);
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toBe(true);
  });

  it('never reports free while the lookup is undetermined and a live lock cannot be judged (pgrep timeout under load)', async () => {
    // Root cause of the scheduled "Failed to connect to browser": a slow pgrep at cron time used
    // to be swallowed as "no processes → free", so the launch proceeded onto a still-locked
    // profile. An undetermined lookup with a live, unjudgeable lock must poll to the deadline and return false.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wait-unknown-'));
    const profile = path.join(tmp, '.temp', 'browser-profile');
    fs.mkdirSync(profile, { recursive: true });
    fs.symlinkSync(`somehost-${process.pid}`, path.join(profile, 'SingletonLock'));
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true);
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation(() => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); });
    pgrepThrows(pgrepUndetermined());

    const promise = waitForProfileFree(tmp, 500, { kill: true });
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toBe(false);
    // No PID was ever identified, so nothing is killed on the unknown branch.
    expect(killSpy).not.toHaveBeenCalledWith(expect.anything(), 'SIGTERM');
    expect(killSpy).not.toHaveBeenCalledWith(expect.anything(), 'SIGKILL');
    readSpy.mockRestore();
    killSpy.mockRestore();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('polls until no processes remain, then returns true', async () => {
    let calls = 0;
    drivePgrep(() => {
      calls++;
      // first 2 polls: process still alive; 3rd: gone
      return calls < 3 ? { out: '12345\n' } : { err: pgrepExit1() };
    });

    const promise = waitForProfileFree('/workspace', 5000);
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toBe(true);
    expect(calls).toBe(3);
  });

  it('returns false after timeout when processes never exit', async () => {
    pgrepReturns('12345\n');

    const promise = waitForProfileFree('/workspace', 300);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe(false);
  });

  it('asks with SIGTERM first and escalates to SIGKILL on every poll once the grace period is over', async () => {
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true);
    let calls = 0;
    drivePgrep(() => {
      calls++;
      // stuck for 45 polls (> grace period), then gone
      return calls < 45 ? { out: '12345\n' } : { err: pgrepExit1() };
    });

    const promise = waitForProfileFree('/workspace', 20_000, { kill: true });
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toBe(true);
    expect(killSpy).toHaveBeenNthCalledWith(1, 12345, 'SIGTERM');
    expect(killSpy.mock.calls.filter(c => c[1] === 'SIGTERM')).toHaveLength(1);
    expect(killSpy.mock.calls.filter(c => c[1] === 'SIGKILL').length).toBeGreaterThan(1);
    killSpy.mockRestore();
  });

  it('does not kill when kill option is omitted', async () => {
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true);
    pgrepReturns('12345\n');

    const promise = waitForProfileFree('/workspace', 300);
    await vi.runAllTimersAsync();
    await promise;

    expect(killSpy).not.toHaveBeenCalled();
    killSpy.mockRestore();
  });
});

describe('SingletonLock holder fallback (pgrep-independent)', () => {
  let tmpDir: string;
  let profileDir: string;

  beforeEach(() => {
    mockExecFile.mockReset();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lockholder-'));
    profileDir = path.join(tmpDir, '.temp', 'browser-profile');
    fs.mkdirSync(profileDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('stops the SingletonLock holder when the lookup is undetermined AND its cmdline matches', async () => {
    // pgrep times out (undetermined) → the only way to find the holder is the lock symlink, but we
    // must confirm the PID actually uses this profile (via /proc cmdline) before killing it.
    vi.useFakeTimers();
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true); // kill(pid,0)=alive, signals captured
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((p: fs.PathOrFileDescriptor) => {
      if (String(p).startsWith('/proc/')) return `chromium\0--user-data-dir=${profileDir}\0`;
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    });
    pgrepThrows(pgrepUndetermined());
    fs.symlinkSync(`somehost-${process.pid}`, path.join(profileDir, 'SingletonLock'));

    const done = killOrphanedChromium(tmpDir);
    await vi.runAllTimersAsync();
    await done;

    expect(killSpy).toHaveBeenCalledWith(process.pid, 'SIGTERM');
    expect(killSpy).toHaveBeenCalledWith(process.pid, 'SIGKILL');
    killSpy.mockRestore();
    readSpy.mockRestore();
    vi.useRealTimers();
  });

  it('does NOT kill a stale-lock PID when the tool positively reports no match', async () => {
    // Regression guard: a leftover SingletonLock pointing at a (recycled) live PID must not be
    // killed when pgrep says the profile is genuinely free — that PID may be an unrelated process.
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true);
    pgrepThrows(pgrepExit1()); // tool positively: none
    fs.symlinkSync(`somehost-${process.pid}`, path.join(profileDir, 'SingletonLock'));

    await killOrphanedChromium(tmpDir);

    expect(killSpy).not.toHaveBeenCalledWith(process.pid, 'SIGKILL');
    killSpy.mockRestore();
  });

  it('does NOT kill an undetermined-case lock PID whose cmdline does not reference the profile', async () => {
    // Recycled PID: alive, but /proc cmdline shows it is not the Chromium on this profile.
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true);
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((p: fs.PathOrFileDescriptor) => {
      if (String(p).startsWith('/proc/')) return 'some-unrelated-process\0--flag\0';
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    });
    pgrepThrows(pgrepUndetermined());
    fs.symlinkSync(`somehost-${process.pid}`, path.join(profileDir, 'SingletonLock'));

    await killOrphanedChromium(tmpDir);

    expect(killSpy).not.toHaveBeenCalledWith(process.pid, 'SIGKILL');
    killSpy.mockRestore();
    readSpy.mockRestore();
  });
});

describe('pgrep lookup timeout decided by the profile lock', () => {
  let tmpDir: string;
  let profileDir: string;
  const lockPath = () => path.join(profileDir, 'SingletonLock');
  const deadPid = 2_147_483_000;

  beforeEach(() => {
    vi.useFakeTimers();
    mockExecFile.mockReset();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lookup-timeout-'));
    profileDir = path.join(tmpDir, '.temp', 'browser-profile');
    fs.mkdirSync(profileDir, { recursive: true });
    pgrepThrows(pgrepUndetermined());
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function mockProc(cmdline: string | null): void {
    const real = fs.readFileSync;
    vi.spyOn(fs, 'readFileSync').mockImplementation(((p: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
      if (String(p).startsWith('/proc/')) {
        if (cmdline === null) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
        return cmdline;
      }
      return (real as (...a: unknown[]) => unknown)(p, ...rest);
    }) as typeof fs.readFileSync);
  }

  it('is free after one SIGTERM grace period, not at once, when there is no SingletonLock', async () => {
    let done = false;
    const promise = waitForProfileFree(tmpDir, 11_000, { kill: true }).then((v) => { done = v; return v; });
    await vi.advanceTimersByTimeAsync(TERM_GRACE_MS - 500);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(promise).resolves.toBe(true);
  });

  it('is not free while a browser that was seen has dropped its lock but is still alive (graceful shutdown)', async () => {
    // First poll: lock names the live holder → SIGTERM. The browser then removes its lock at the start of its shutdown and keeps flushing.
    fs.symlinkSync(`somehost-${process.pid}`, lockPath());
    mockProc(`chromium\0--user-data-dir=${profileDir}\0`);
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true);
    const promise = waitForProfileFree(tmpDir, 9000, { kill: true });
    await vi.advanceTimersByTimeAsync(150);
    fs.rmSync(lockPath());
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe(false);
    expect(killSpy).toHaveBeenCalledWith(process.pid, 'SIGKILL');
  });

  it('becomes free once the browser that dropped its lock has exited', async () => {
    fs.symlinkSync(`somehost-${process.pid}`, lockPath());
    mockProc(`chromium\0--user-data-dir=${profileDir}\0`);
    let alive = true;
    vi.spyOn(process, 'kill').mockImplementation(((_pid: number, signal?: string | number) => {
      if (signal === 0 && !alive) throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' });
      return true;
    }) as typeof process.kill);
    const promise = waitForProfileFree(tmpDir, 11_000, { kill: true });
    await vi.advanceTimersByTimeAsync(150);
    fs.rmSync(lockPath());
    await vi.advanceTimersByTimeAsync(4000);
    alive = false;
    await vi.advanceTimersByTimeAsync(4000);
    await expect(promise).resolves.toBe(true);
  });

  it('reports the last state: unknown lookup, live holders, or a browser still exiting', async () => {
    fs.symlinkSync(`somehost-${process.pid}`, lockPath());
    mockProc(null);
    vi.spyOn(process, 'kill').mockReturnValue(true);
    const unknown = ensureProfileFreeForLaunch(tmpDir, { timeoutMs: 1500 });
    await vi.runAllTimersAsync();
    await expect(unknown).resolves.toEqual({ free: false, holders: null });
  });

  it('reports a holder that survived the kills', async () => {
    fs.symlinkSync(`somehost-${process.pid}`, lockPath());
    mockProc(`chromium\0--user-data-dir=${profileDir}\0`);
    vi.spyOn(process, 'kill').mockReturnValue(true);
    const state = ensureProfileFreeForLaunch(tmpDir, { timeoutMs: 1500 });
    await vi.runAllTimersAsync();
    await expect(state).resolves.toEqual({ free: false, holders: [process.pid] });
  });

  it('reports an empty holder list when the lock-less settle window did not finish', async () => {
    const state = ensureProfileFreeForLaunch(tmpDir, { timeoutMs: 1500 });
    await vi.runAllTimersAsync();
    await expect(state).resolves.toEqual({ free: false, holders: [] });
  });

  it('a positive tool answer frees the profile even if a seen browser lost its lock', async () => {
    fs.symlinkSync(`somehost-${process.pid}`, lockPath());
    mockProc(`chromium\0--user-data-dir=${profileDir}\0`);
    vi.spyOn(process, 'kill').mockReturnValue(true);
    const state = ensureProfileFreeForLaunch(tmpDir, { timeoutMs: 3000 });
    await vi.advanceTimersByTimeAsync(150);
    fs.rmSync(lockPath());
    pgrepThrows(pgrepExit1());
    await vi.runAllTimersAsync();
    await expect(state).resolves.toMatchObject({ free: true });
  });

  // Contention row: post-job messaging launch (gateway waits 5 s for the bot's browser, never killing it) under a pgrep timeout.
  it('post-job wait: a bot browser that dropped its lock mid-exit holds the launch back for the whole 5 s window, within 5 s', async () => {
    fs.symlinkSync(`somehost-${process.pid}`, lockPath());
    mockProc(`chromium\0--user-data-dir=${profileDir}\0`);
    vi.spyOn(process, 'kill').mockReturnValue(true);
    const start = Date.now();
    const promise = waitForProfileFree(tmpDir, 5000);
    await vi.advanceTimersByTimeAsync(150);
    fs.rmSync(lockPath());
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe(false);
    expect(Date.now() - start).toBeLessThan(5500);
    for (const call of mockExecFile.mock.calls) expect((call[2] as { timeout: number }).timeout).toBeLessThanOrEqual(5000);
  });

  it('post-job wait: without any browser the launch is released inside the 5 s window', async () => {
    const start = Date.now();
    const promise = waitForProfileFree(tmpDir, 5000);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBe(true);
    expect(Date.now() - start).toBeLessThan(5000);
  });

  it('getProfileHolderPids keeps "no lock, no tool answer" undetermined', async () => {
    await expect(getProfileHolderPids(tmpDir)).resolves.toBeNull();
  });

  it('getProfileHolderPids: a stale lock means nothing holds the profile', async () => {
    fs.symlinkSync(`somehost-${deadPid}`, lockPath());
    await expect(getProfileHolderPids(tmpDir)).resolves.toEqual([]);
  });

  it('treats a lock pointing at a dead PID as stale and removes it on launch prep', async () => {
    fs.symlinkSync(`somehost-${deadPid}`, lockPath());
    const promise = ensureProfileFreeForLaunch(tmpDir);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toMatchObject({ free: true });
    expect(fs.existsSync(lockPath())).toBe(false);
  });

  it('keeps a live holder whose cmdline matches: SIGTERM, then SIGKILL, never free', async () => {
    fs.symlinkSync(`somehost-${process.pid}`, lockPath());
    mockProc(`chromium\0--user-data-dir=${profileDir}\0`);
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true);

    const promise = waitForProfileFree(tmpDir, 5000, { kill: true });
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toBe(false);
    expect(killSpy).toHaveBeenCalledWith(process.pid, 'SIGTERM');
    expect(killSpy).toHaveBeenCalledWith(process.pid, 'SIGKILL');
  });

  it('stays unknown (never free) for a live lock whose cmdline is unreadable', async () => {
    fs.symlinkSync(`somehost-${process.pid}`, lockPath());
    mockProc(null);
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true);

    const promise = waitForProfileFree(tmpDir, 1000, { kill: true });
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toBe(false);
    expect(killSpy).not.toHaveBeenCalledWith(expect.anything(), 'SIGTERM');
  });

  it('treats a live PID that is not a Chromium of this profile (recycled) as stale', async () => {
    fs.symlinkSync(`somehost-${process.pid}`, lockPath());
    mockProc('unrelated\0--flag\0');
    vi.spyOn(process, 'kill').mockReturnValue(true);

    const promise = waitForProfileFree(tmpDir, 5000, { kill: true });
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toBe(true);
  });
});

describe('ensureProfileFreeForLaunch', () => {
  let tmpDir: string;

  beforeEach(() => {
    vi.useFakeTimers();
    mockExecFile.mockReset();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ensure-free-'));
    fs.mkdirSync(path.join(tmpDir, '.temp', 'browser-profile'), { recursive: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns true and removes lock files but PRESERVES the session (locks-only default)', async () => {
    pgrepThrows(pgrepExit1()); // profile positively free
    const profileDir = path.join(tmpDir, '.temp', 'browser-profile');
    fs.writeFileSync(path.join(profileDir, 'SingletonLock'), 'stale');
    fs.mkdirSync(path.join(profileDir, 'Default'), { recursive: true });
    fs.writeFileSync(path.join(profileDir, 'Default', 'Current Session'), 'warm-login');

    const promise = ensureProfileFreeForLaunch(tmpDir);
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toMatchObject({ free: true });
    expect(fs.existsSync(path.join(profileDir, 'SingletonLock'))).toBe(false);
    expect(fs.existsSync(path.join(profileDir, 'Default', 'Current Session'))).toBe(true);
  });

  it('with fullWipe also clears session-restore files (crash recovery)', async () => {
    pgrepThrows(pgrepExit1());
    const profileDir = path.join(tmpDir, '.temp', 'browser-profile');
    fs.mkdirSync(path.join(profileDir, 'Default'), { recursive: true });
    fs.writeFileSync(path.join(profileDir, 'Default', 'Current Session'), 'session');

    const promise = ensureProfileFreeForLaunch(tmpDir, { fullWipe: true });
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toMatchObject({ free: true });
    expect(fs.existsSync(path.join(profileDir, 'Default', 'Current Session'))).toBe(false);
  });

  it('returns false when a holder never releases the profile', async () => {
    pgrepReturns('12345\n');
    vi.spyOn(process, 'kill').mockReturnValue(true);

    const promise = ensureProfileFreeForLaunch(tmpDir, { timeoutMs: 300 });
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toMatchObject({ free: false });
  });

  // Default window: 8 s to find the holder gone + the 3 s SIGTERM grace, so SIGKILL still gets its old 8 s.
  it('keeps the SIGKILL window of the 8 s default after the SIGTERM grace period', async () => {
    const killSpy = vi.spyOn(process, 'kill').mockReturnValue(true);
    pgrepReturns('12345\n');
    const start = Date.now();

    const promise = ensureProfileFreeForLaunch(tmpDir);
    await vi.runAllTimersAsync();

    await expect(promise).resolves.toMatchObject({ free: false });
    expect(Date.now() - start).toBeGreaterThanOrEqual(11_000);
    expect(killSpy.mock.calls.filter((c) => c[1] === 'SIGKILL').length).toBeGreaterThan(30);
  });
});
