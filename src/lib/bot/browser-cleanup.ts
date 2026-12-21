import { execFile, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { loginProfilePath } from '@/lib/bot/profile-path';
import { SESSION_FILE } from '@/lib/ka/management-api';
import { KA_ORIGINS } from '@/lib/browser/cookies';

/**
 * Run a command and resolve its stdout — the async counterpart to execFileSync, so the profile lookup never blocks the event loop
 * (waitForProfileFree polls it ~80× per 8s window). Hand-rolled Promise with an explicit, mockable callback shape; rejects with the
 * underlying error (`.code` = exit code or 'ENOENT').
 */
function execFileText(file: string, args: string[], opts: { timeout?: number } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { encoding: 'utf8', timeout: opts.timeout ?? 3000, maxBuffer: 1 << 20 }, (err, stdout) => {
      if (err) reject(err);
      else resolve(typeof stdout === 'string' ? stdout : String(stdout));
    });
  });
}

/**
 * Detect the chromium/chrome binary path on the current platform.
 * Tries Linux, macOS, Windows in order, then falls back to which/where lookup.
 */
export function detectBrowserBin(): string {
  // Linux standard paths
  const linuxPaths = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/snap/bin/chromium',
    '/usr/bin/microsoft-edge',
  ];
  for (const p of linuxPaths) {
    if (fs.existsSync(p)) return p;
  }

  // macOS paths
  const macPaths = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];
  for (const p of macPaths) {
    if (fs.existsSync(p)) return p;
  }

  // Windows paths
  if (process.platform === 'win32') {
    const winPaths: string[] = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      'C:\\Program Files\\Chromium\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    ].filter(Boolean);
    for (const p of winPaths) {
      if (p && fs.existsSync(p)) return p;
    }
  }

  // Generic fallback: try which/where
  const candidates = ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable'];
  for (const bin of candidates) {
    try {
      const cmd = process.platform === 'win32' ? 'where' : 'which';
      const result = execFileSync(cmd, [bin], { encoding: 'utf-8', timeout: 2000 }).trim().split('\n')[0];
      if (result && fs.existsSync(result)) return result;
    } catch {
      // not found
    }
  }

  return 'chromium';
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/**
 * True if the PID is a live process. `process.kill(pid, 0)` sends no signal but throws ESRCH when
 * the process is gone; EPERM means it exists but is owned by another user (still alive).
 */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as { code?: string }).code === 'EPERM';
  }
}

/**
 * Synchronous, cheap check whether some live process holds the workspace's browser profile lock
 * (a detached bot that survived an app restart). Used where the async process-table lookup would
 * block: the publish-queue recovery at server start.
 */
export function profileLockHeld(workspace: string): boolean {
  const pid = readSingletonLockPid(loginProfilePath(workspace));
  return pid !== null && isProcessAlive(pid);
}

/**
 * Read the PID that holds the profile from Chromium's `SingletonLock` symlink (`SingletonLock -> <hostname>-<pid>`): a pgrep-independent
 * fallback when the process lookup times out. Returns null when the lock is absent, not a symlink, or has no parseable trailing PID.
 */
function readSingletonLockPid(profileDir: string): number | null {
  try {
    const target = fs.readlinkSync(path.join(profileDir, 'SingletonLock'));
    const match = target.match(/-(\d+)$/);
    if (!match) return null;
    const pid = Number(match[1]);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null; // no lock / not a symlink / unreadable
  }
}

/**
 * State of the profile's SingletonLock, the pgrep-independent view of "is a browser running on this profile":
 * `none` = no lock (Chromium creates it at start and removes it at a clean exit), `stale` = lock whose PID is gone or is not a Chromium of
 * this profile (recycled), `holder` = live Chromium of this profile, `unknown` = a lock exists but cannot be judged (unparseable target,
 * live PID whose cmdline is unreadable, e.g. no /proc).
 */
type ProfileLockState = { kind: 'none' | 'stale' | 'unknown' } | { kind: 'holder'; pid: number };

function inspectProfileLock(profileDir: string): ProfileLockState {
  const lockPath = path.join(profileDir, 'SingletonLock');
  try {
    fs.lstatSync(lockPath);
  } catch (err) {
    return (err as { code?: string }).code === 'ENOENT' ? { kind: 'none' } : { kind: 'unknown' };
  }
  const pid = readSingletonLockPid(profileDir);
  if (pid === null) return { kind: 'unknown' };
  if (!isProcessAlive(pid)) return { kind: 'stale' };
  try {
    const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf-8');
    return cmdline.includes(`user-data-dir=${profileDir}`) ? { kind: 'holder', pid } : { kind: 'stale' };
  } catch {
    return { kind: 'unknown' };
  }
}

// Poll lookups get a longer pgrep budget than one-off lookups: each poll scans the whole process table, which can exceed 3 s on a loaded host.
const POLL_LOOKUP_TIMEOUT_MS = 8000;

/**
 * Ask the OS process table who references this profile (pgrep on Unix, wmic on Windows). Returns `[]` only when the tool positively
 * reported no match, or `null` when it could not determine the answer (timeout, missing binary, other error).
 */
async function findProfilePidsViaTool(profileDir: string, timeout?: number): Promise<number[] | null> {
  if (process.platform === 'win32') {
    try {
      const escaped = profileDir.replace(/\\/g, '\\\\');
      const result = await execFileText(
        'wmic',
        ['process', 'where', `commandline like '%${escaped}%'`, 'get', 'processid', '/format:csv'],
      );
      return result
        .split('\n')
        .slice(1)
        .map(line => line.trim().split(',').pop()?.trim())
        .filter((pid): pid is string => Boolean(pid && /^\d+$/.test(pid)))
        .map(Number);
    } catch (err) {
      // wmic removed (modern Windows) → cannot detect, fall back to "assume free" like the old
      // behavior. Any other error (timeout) → genuinely undetermined.
      return (err as { code?: string }).code === 'ENOENT' ? [] : null;
    }
  }

  try {
    const result = (await execFileText('pgrep', ['-f', `user-data-dir=${profileDir}`], { timeout })).trim();
    if (!result) return [];
    return result
      .split('\n')
      .filter(Boolean)
      .map(Number)
      .filter(n => Number.isInteger(n) && n > 0);
  } catch (err) {
    // execFile rejects with `.code` = exit code (number) on non-zero exit, or 'ENOENT' for a missing binary. Exit code 1 = definitive
    // "no match"; ENOENT falls back to "assume free"; everything else (timeout, permission error) is undetermined → null, never "free".
    const code = (err as { code?: number | string }).code;
    if (code === 1 || code === 'ENOENT') return [];
    return null;
  }
}

/**
 * Holders of a profile plus where an empty answer came from: `tool` = the process table said so, `lock` = the lock file (a dead or
 * recycled PID means the browser main process exited), `lock-none` = no lock file. The last one is weak evidence: Chromium removes its
 * lock at the START of a graceful shutdown, before the cookie database is flushed, so a lock-less profile may still be written to.
 */
type ProfileLookup = { pids: number[]; source: 'tool' | 'lock' | 'lock-none' } | null;

/**
 * Who holds this profile: the OS process lookup when it can answer, else the lock file: a stale lock (dead or recycled PID) = free,
 * a live Chromium of this profile = its PID, no lock = free with weak evidence, anything else null = unknown, never "free".
 */
async function lookupProfile(profileDir: string, lookupTimeoutMs?: number): Promise<ProfileLookup> {
  const viaTool = await findProfilePidsViaTool(profileDir, lookupTimeoutMs);
  if (viaTool !== null) return { pids: viaTool, source: 'tool' };

  const lock = inspectProfileLock(profileDir);
  if (lock.kind === 'none') return { pids: [], source: 'lock-none' };
  if (lock.kind === 'stale') return { pids: [], source: 'lock' };
  if (lock.kind === 'holder') return { pids: [lock.pid], source: 'lock' };
  return null;
}

/**
 * Holder PIDs for killing and reporting: `null` = unknown, and also "no lock, no tool answer" (not proof that nothing is running).
 * Shared by killOrphanedChromium and getProfileHolderPids.
 */
async function findProfilePids(profileDir: string): Promise<number[] | null> {
  const found = await lookupProfile(profileDir);
  return found === null || (found.pids.length === 0 && found.source === 'lock-none') ? null : found.pids;
}

/**
 * PIDs of live Chromium processes holding this workspace's browser profile, or `null` when the
 * lookup could not be determined (see findProfilePids). Exported so callers can surface the
 * cleanup state (e.g. into a job log) when a launch is about to proceed on an unconfirmed profile.
 */
export function getProfileHolderPids(workspace: string): Promise<number[] | null> {
  return findProfilePids(loginProfilePath(workspace));
}

// How long a Chromium gets to exit after SIGTERM before it is killed hard. On SIGTERM its main
// process flushes the cookie database; a SIGKILL during a login leaves half an Auth0 session in the
// shared profile, which later shows up as "login.kleinanzeigen.de leitete Sie zu oft weiter".
export const TERM_GRACE_MS = 3000;
// Default window to get a profile free: 8 s to find the holder gone plus the SIGTERM grace, so the
// SIGKILL escalation still has its former 8 s on a slow host.
const DEFAULT_FREE_TIMEOUT_MS = 8000 + TERM_GRACE_MS;

/** Ask a single PID to exit (SIGTERM / taskkill without /F) so it can flush its profile. No-op if gone. */
function softKill(pid: number): void {
  if (process.platform === 'win32') {
    try { execFileSync('taskkill', ['/PID', String(pid)], { timeout: 3000 }); } catch { /* already gone */ }
  } else {
    try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
  }
}

/**
 * Send a hard kill (SIGKILL / taskkill /F) to a single PID. No-op if already gone.
 */
function hardKill(pid: number): void {
  if (process.platform === 'win32') {
    try { execFileSync('taskkill', ['/F', '/PID', String(pid)], { timeout: 3000 }); } catch { /* already gone */ }
  } else {
    try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
  }
}

/**
 * The browser MAIN process among a profile's holders: only it shuts down gracefully on SIGTERM and flushes the cookie database
 * (helpers `--type=…` exit at once). Where /proc is unreadable (macOS, Windows) the lowest pid, the parent, is taken as the main process.
 */
function browserMainPids(pids: number[]): number[] {
  if (pids.length === 0) return [];
  const known = pids.flatMap((pid) => {
    try { return [{ pid, helper: fs.readFileSync(`/proc/${pid}/cmdline`, 'utf-8').includes('--type=') }]; } catch { return []; }
  });
  if (known.length === 0) return [Math.min(...pids)];
  return known.filter((k) => !k.helper).map((k) => k.pid);
}

/**
 * Stop the Chromium processes of one workspace's browser profile (Linux/macOS via pgrep, Windows via wmic + taskkill); other users'
 * sessions stay unaffected. The main process gets SIGTERM and a short grace period to flush its cookies; survivors are killed hard.
 */
export async function killOrphanedChromium(workspace: string): Promise<void> {
  const profileDir = loginProfilePath(workspace);
  const pids = await findProfilePids(profileDir);
  // null = lookup undetermined (pgrep timeout / missing). We have no PIDs to target, so this is
  // a no-op — but waitForProfileFree({kill:true}) keeps re-issuing kills across its poll window,
  // which is where an under-load host eventually reaps the holder once pgrep recovers.
  if (pids === null || pids.length === 0) return;
  for (const pid of browserMainPids(pids)) softKill(pid);
  const deadline = Date.now() + TERM_GRACE_MS;
  while (Date.now() < deadline && pids.some(isProcessAlive)) await sleep(100);
  for (const pid of pids) {
    if (isProcessAlive(pid)) hardKill(pid);
  }
}

// Lock / IPC files that block a fresh browser startup after an unclean shutdown; they carry no user state.
// Keep this list (and STALE_CACHE_DIRS below) in step with docker/entrypoint.sh's boot-time sweep.
const LOCK_FILES = [
  'SingletonLock', 'SingletonCookie', 'SingletonSocket',
  'DevToolsActivePort',
  'CrashpadMetrics-active.pma',
];

// Session-restore state (tab list): current Chromium keeps it in Default/Sessions/ (Session_*, Tabs_*); the single files are older names.
// Only wiped on full crash recovery (cleanBrowserProfile) and at kiosk start; no login state (cookies live in the cookie database,
// see seedChromiumPrefs). Keep docker/entrypoint.sh in step.
const SESSION_PATHS = [
  path.join('Default', 'Sessions'),
  path.join('Default', 'Current Session'),
  path.join('Default', 'Current Tabs'),
  path.join('Default', 'Last Session'),
  path.join('Default', 'Last Tabs'),
];

// Cache directories that corrupt easily and regenerate automatically
const STALE_CACHE_DIRS = [
  'Default/GPUCache', 'Default/Cache', 'Default/Code Cache', 'Default/DawnCache',
];

/**
 * Remove only lock files — safe before every run. Preserves session-restore files and caches
 * (so Chromium can reuse V8/GPU bytecode).
 */
export function cleanStaleLocks(workspace: string, profileName: string = 'browser-profile'): void {
  const profileDir = path.join(workspace, '.temp', profileName);
  for (const f of LOCK_FILES) {
    try { fs.unlinkSync(path.join(profileDir, f)); } catch { /* fine */ }
  }
}

/**
 * Remove only the tab-restore files and folder, so the next browser starts with just its start URL.
 * Cookies are not touched (they live in the cookie database).
 */
export function clearSessionRestoreFiles(workspace: string, profileName: string = 'browser-profile'): void {
  const profileDir = path.join(workspace, '.temp', profileName);
  for (const rel of SESSION_PATHS) {
    try { fs.rmSync(path.join(profileDir, rel), { recursive: true, force: true }); } catch { /* fine */ }
  }
}

/**
 * Full cleanup: remove lock files, session-restore files, and cache dirs.
 * Only call on crash recovery — the cache wipe forces Chromium to rebuild V8 bytecode and GPU
 * shaders on the next startup. Cookies are never touched.
 */
export function cleanBrowserProfile(workspace: string, profileName: string = 'browser-profile'): void {
  cleanStaleLocks(workspace, profileName);
  clearSessionRestoreFiles(workspace, profileName);
  const profileDir = path.join(workspace, '.temp', profileName);
  for (const dir of STALE_CACHE_DIRS) {
    try { fs.rmSync(path.join(profileDir, dir), { recursive: true, force: true }); } catch { /* fine */ }
  }
}

// Login state of the browser profile: the cookie database (Chromium moved it into Network/),
// and the web storage Auth0 keeps its login state in.
const LOGIN_STATE_PATHS = [
  path.join('Default', 'Cookies'), path.join('Default', 'Cookies-journal'),
  path.join('Default', 'Network', 'Cookies'), path.join('Default', 'Network', 'Cookies-journal'),
  path.join('Default', 'Local Storage'), path.join('Default', 'Session Storage'),
];

/**
 * "Kleinanzeigen-Login zurücksetzen": delete the saved session (login-session.json), the browser's
 * cookies and web storage and the tab-restore files — NOT the rest of the profile (preferences,
 * caches). Only call while no browser holds the profile (the database would be rewritten).
 */
export function resetKleinanzeigenLoginFiles(workspace: string, profileName: string = 'browser-profile'): void {
  try { fs.unlinkSync(path.join(workspace, SESSION_FILE)); } catch { /* none saved */ }
  const profileDir = path.join(workspace, '.temp', profileName);
  for (const rel of [...LOGIN_STATE_PATHS, ...SESSION_PATHS]) {
    try { fs.rmSync(path.join(profileDir, rel), { recursive: true, force: true }); } catch { /* fine */ }
  }
  // The same site data the automatic reset clears per origin (Storage.clearDataForOrigin "all"):
  // IndexedDB of the Kleinanzeigen/Auth0 hosts and the service workers with their Cache Storage.
  const hosts = KA_ORIGINS.map((o) => new URL(o).host);
  const indexedDb = path.join(profileDir, 'Default', 'IndexedDB');
  try {
    for (const name of fs.readdirSync(indexedDb)) {
      if (hosts.some((h) => name.includes(h))) fs.rmSync(path.join(indexedDb, name), { recursive: true, force: true });
    }
  } catch { /* no IndexedDB yet */ }
  try { fs.rmSync(path.join(profileDir, 'Default', 'Service Worker'), { recursive: true, force: true }); } catch { /* fine */ }
}

/**
 * Ensure the workspace's shared browser profile is FREE before a fresh headless launch; every launch site (bot queue, messaging,
 * MFA, VNC) funnels through this. It polls, re-killing any holder each round, until the lock is released, then removes stale lock files.
 * Returns the state of the last check: `free` false when the profile could not be confirmed free in the window, `holders` the PIDs still
 * seen (`null` = the lookup could not decide, `[]` = nothing found but a browser that was seen has not finished exiting).
 * `fullWipe` also clears session-restore + cache files (crash recovery).
 */
export async function ensureProfileFreeForLaunch(
  workspace: string,
  opts: { fullWipe?: boolean; timeoutMs?: number } = {},
): Promise<ProfileState> {
  const { fullWipe = false, timeoutMs = DEFAULT_FREE_TIMEOUT_MS } = opts;
  // No standalone kill here: the first poll already looks up and stops any
  // holder (kill:true), so a separate killOrphanedChromium would just duplicate that lookup+stop.
  const state = await pollProfile(workspace, timeoutMs, { kill: true });
  if (fullWipe) cleanBrowserProfile(workspace);
  else cleanStaleLocks(workspace);
  return state;
}

/**
 * Poll until no Chromium process is using the workspace's browser profile, or the timeout expires.
 */
export async function waitForProfileFree(
  workspace: string,
  timeoutMs = 8000,
  opts: { kill?: boolean } = {},
): Promise<boolean> {
  return (await pollProfile(workspace, timeoutMs, opts)).free;
}

export interface ProfileState {
  free: boolean;
  holders: number[] | null;
}

async function pollProfile(workspace: string, timeoutMs: number, opts: { kill?: boolean }): Promise<ProfileState> {
  const profileDir = loginProfilePath(workspace);
  const deadline = Date.now() + timeoutMs;
  const seenAt = new Map<number, number>();
  // Every PID any poll has seen, whether or not it is killed: a lock-derived "free" is void while one of them still runs.
  const seen = new Set<number>();
  let locklessSince = 0;
  let holders: number[] | null = null;
  while (Date.now() < deadline) {
    // A single lookup never outlasts the caller's window (a 5 s wait must not turn into 8 s).
    const found = await lookupProfile(profileDir, Math.max(1000, Math.min(POLL_LOOKUP_TIMEOUT_MS, deadline - Date.now())));
    const pids = found?.pids ?? null;
    for (const pid of pids ?? []) seen.add(pid);
    holders = pids;
    if (found !== null && found.pids.length === 0) {
      const fromLock = found.source !== 'tool';
      const alive = fromLock ? [...seen].filter(isProcessAlive) : [];
      if (alive.length > 0) {
        holders = alive;
        locklessSince = 0;
      } else if (found.source !== 'lock-none') {
        // POSITIVELY free (pgrep exit 1 / empty, or a stale lock). Short grace period: the OS releases file handles
        // asynchronously after process exit, so a new Chromium starting immediately may still find locked files.
        await sleep(300);
        return { free: true, holders: [] };
      } else {
        // No lock file and no tool answer: a SIGTERM'd Chromium has already removed its lock but is still flushing the profile.
        // Free only after one SIGTERM grace period without a sign of life.
        locklessSince ||= Date.now();
        if (Date.now() - locklessSince >= TERM_GRACE_MS) {
          await sleep(300);
          return { free: true, holders: [] };
        }
      }
    } else {
      locklessSince = 0;
    }
    // holders === null → lookup undetermined: not treated as free, polling continues (there is no PID to kill). A browser seen earlier
    // that dropped its lock is still in `holders` (alive list) and keeps being killed.
    if (opts.kill && holders !== null) {
      // The browser main process gets SIGTERM once; every holder still alive after the grace period gets SIGKILL on EVERY poll
      // (a process stuck in uninterruptible I/O ignores signals until it becomes killable).
      const now = Date.now();
      const fresh = holders.filter((pid) => !seenAt.has(pid));
      for (const pid of browserMainPids(fresh)) softKill(pid);
      for (const pid of fresh) seenAt.set(pid, now);
      for (const pid of holders) {
        if (now - (seenAt.get(pid) ?? now) >= TERM_GRACE_MS) hardKill(pid);
      }
    }
    await sleep(100);
  }
  // Timed out — profile is still held (or its state could not be confirmed). Caller decides
  // whether to proceed or surface a warning.
  return { free: false, holders };
}
