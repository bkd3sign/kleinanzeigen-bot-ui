import { ApiError } from '@/lib/security/validation';
import { spawn, execFileSync, type ChildProcess } from 'child_process';
import { mkdirSync, existsSync, readFileSync, writeFileSync, unlinkSync } from 'fs';
import path from 'path';
import { allocateVncSlot, releaseVncSlot, getVncSlot, vncSessionCount, MAX_VNC_SESSIONS, DISPLAY_START } from '@/lib/vnc/ports';
import { vncToken, writeVncToken, removeVncToken, clearVncToken, purgeVncTokens } from '@/lib/vnc/tokens';
import { loginProfilePath } from '@/lib/bot/profile-path';
import { ensureProfileFreeForLaunch, clearSessionRestoreFiles } from '@/lib/bot/browser-cleanup';
import { waitForCdp, cdpHttpGet, openOnlyTab, sleep } from '@/lib/browser/cdp';
import { watchLoginLoop, resetLoginAfterLoop, LoginLoopDetector, type LoginLoopReason } from '@/lib/browser/login-loop';
import { stopBrowserProcess } from '@/lib/browser/stop-browser';
import { clearLoginLoop, setLoginLoop } from '@/lib/vnc/loop-state';
import { isLoggedInUrl } from '@/lib/vnc/login-url';
import { acquireBrowserLock, releaseBrowserLock } from '@/lib/bot/browser-lock';
import { readMergedConfig } from '@/lib/yaml/config';
import { resolveBrowserMode, runsOnVncDisplay } from '@/lib/bot/browser-mode';
import { releaseBrowserAndRetrySync } from '@/lib/messaging/release-browser';

// Start directly on the SSO login page so a logged-out user lands straight in the Auth0 login (a protected start page returned HTTP 500
// after a manual login). A returning logged-in user is redirected away, which isLoggedInUrl detects as the transition to logged-in.
const KA_START_URL = 'https://www.kleinanzeigen.de/m-einloggen-sso.html';
// CDP_BASE starts at 9300 to stay clear of the messaging-browser range defined in ports.ts
const CDP_BASE = 9300;
// Cold Chromium+Xvnc boot on slow/loaded hosts (small aarch64 VMs) can take well over the
// old 45s; a warm restart returns in seconds. Keep useVncLogin's connecting-timeout > this.
const CDP_COLD_START_TIMEOUT_MS = 90_000;
// Xvnc creates its X11 socket shortly after spawn and Chromium aborts ("Missing X server or $DISPLAY") if it connects first, so the socket is polled
// before launching Chromium. The budget (X-wait ≤20s plus the 90s CDP-wait) stays below useVncLogin's 120s connecting timeout.
const X_SERVER_READY_TIMEOUT_MS = 20_000;
// Grace period after SIGTERM before escalating an orphaned Xvnc to SIGKILL (freeXDisplay).
const XVNC_TERM_GRACE_MS = 2_000;
const XVNC_TERM_POLL_MS = 100;

export interface VncSession {
  workspace: string;
  display: number;
  rfbPort: number;
  cdpPort: number;
  token: string;
  status: 'starting' | 'ready' | 'error';
}

interface VncEntry {
  session: VncSession;
  xvnc: ChildProcess;
  wm: ChildProcess;
  // Kiosk (login) browser. Absent while a visible bot run uses the display with its own browser.
  chromium?: ChildProcess;
  // The kiosk's CDP endpoint answered: only then may callers read cookies/URLs from cdpPort.
  kioskReady: boolean;
  // Stops the redirect-loop watcher of the kiosk browser.
  stopLoopWatch?: () => void;
  // Remembers whether the tab already showed an error page, across re-armed watchers.
  loopDetector: LoginLoopDetector;
  // When an error page was last probed (epoch ms), see LOOP_PROBE_MIN_INTERVAL_MS.
  lastProbeAt: number;
  // How often the login data was reset after a redirect loop in this session (resets only once).
  loopResets: number;
  // Epoch ms when the login window was last seen open (client heartbeat). Used to
  // auto-stop idle visible-mode sessions that would otherwise run until container restart.
  lastWindowSeenAt: number;
}

// Persist across HMR restarts, mirroring the pattern from jobs.ts / ports.ts
const g = globalThis as unknown as {
  __vncSessions?: Map<string, VncEntry>;
  __vncStarting?: Map<string, Promise<void>>;
  __vncReaper?: NodeJS.Timeout;
};
if (!g.__vncSessions) g.__vncSessions = new Map<string, VncEntry>();
if (!g.__vncStarting) g.__vncStarting = new Map<string, Promise<void>>();
const sessions: Map<string, VncEntry> = g.__vncSessions;
const starting: Map<string, Promise<void>> = g.__vncStarting;

export function getVncSession(workspace: string): VncSession | undefined {
  return sessions.get(workspace)?.session;
}

/** CDP port of the running kiosk (login) browser — undefined while none runs (e.g. a visible bot run). */
export function getVncKioskPort(workspace: string): number | undefined {
  const entry = sessions.get(workspace);
  return entry?.chromium && entry.kioskReady ? entry.session.cdpPort : undefined;
}

/** Whether a kiosk (login) browser is running or still starting: it owns the shared profile. */
export function isVncKioskActive(workspace: string): boolean {
  return !!sessions.get(workspace)?.chromium;
}

// Run start/stop steps of one workspace one after another, so a display start, a kiosk start
// and a kiosk stop never interleave (double Xvnc spawn, killing a half-started kiosk).
function serialized<T>(workspace: string, fn: () => Promise<T>): Promise<T> {
  const run = (starting.get(workspace) ?? Promise.resolve()).then(fn);
  const tail = run.then(() => undefined, () => undefined);
  starting.set(workspace, tail);
  void tail.then(() => { if (starting.get(workspace) === tail) starting.delete(workspace); });
  return run;
}

/** Mark the login window as currently open (client heartbeat), resetting the idle timer. */
export function touchVncWindow(workspace: string): void {
  const entry = sessions.get(workspace);
  if (entry) entry.lastWindowSeenAt = Date.now();
}

/** Whether the session's window has been closed longer than idleMs (no recent heartbeat). */
export function isVncWindowIdle(workspace: string, idleMs: number): boolean {
  const entry = sessions.get(workspace);
  return entry ? Date.now() - entry.lastWindowSeenAt > idleMs : false;
}

/** Auto-stop a session whose login window has been closed this long with no running job. */
export const VNC_IDLE_MS = 10 * 60 * 1000;
const VNC_REAP_INTERVAL_MS = 60_000;

/**
 * Whether a session's idle kiosk may be stopped now: the window has been closed past VNC_IDLE_MS, no job
 * of the workspace runs on it, and visible mode (display kept up on purpose) does not apply.
 * Single rule for the status route and the background reaper.
 */
export async function shouldReapVncSession(workspace: string): Promise<boolean> {
  if (!isVncWindowIdle(workspace, VNC_IDLE_MS)) return false;
  if (runsOnVncDisplay(resolveBrowserMode(readMergedConfig(workspace)))) return false;
  // Dynamic import avoids a circular dependency (jobs → queue → lifecycle).
  const { isWorkspaceJobRunning } = await import('@/lib/bot/jobs');
  return !isWorkspaceJobRunning(workspace);
}

/**
 * Reap idle kiosks without any client request: a login window that nobody polls any more (tab closed,
 * login adopted elsewhere) would otherwise hold the profile and block Kleinanzeigen requests. Idempotent.
 */
export function startVncIdleReaper(): void {
  if (g.__vncReaper) return;
  const timer = setInterval(() => {
    for (const workspace of [...sessions.keys()]) {
      void shouldReapVncSession(workspace)
        .then(reap => (reap ? stopVncLogin(workspace).then(() => console.info(`[vnc] login window closed after idle: ${path.basename(workspace)}`)) : undefined))
        .catch(() => { /* config unreadable or stop failed: retried on the next tick */ });
    }
  }, VNC_REAP_INTERVAL_MS);
  timer.unref();
  g.__vncReaper = timer;
}

// Poll whether the manual login in the VNC browser has succeeded, by reading the
// active page URL via the CDP HTTP endpoint (no WebSocket needed). Used to
// auto-close the login modal and re-run the job once the user is logged in.
export async function isVncLoggedIn(workspace: string): Promise<boolean> {
  const port = getVncKioskPort(workspace);
  if (port === undefined) return false;
  try {
    const targets = await cdpHttpGet<Array<{ type: string; url: string }>>(port, '/json');
    const page = targets.find(t => t.type === 'page');
    return page ? isLoggedInUrl(page.url) : false;
  } catch {
    return false;
  }
}

// After a noVNC client (resize=remote) shrank the framebuffer and disconnected, Xvnc keeps that size, so a later bot run would see
// KA's mobile layout (<768px). Resize the display back to desktop geometry before the bot's browser opens (best effort: xrandr may be absent).
export async function ensureDesktopGeometry(display: number): Promise<void> {
  try {
    const current = execFileSync('xrandr', ['--display', `:${display}`, '--current'], { encoding: 'utf-8' });
    const width = /current (\d+) x \d+/.exec(current)?.[1];
    if (width && Number(width) >= 768) return;
    execFileSync('xrandr', ['--display', `:${display}`, '-s', '1280x800']);
  } catch {
    // noVNC reconnects re-fit the window anyway; worst case the bot runs on the
    // shrunken layout as before this guard existed
  }
}

// Configure the Chromium profile's Preferences before launch, merged into existing ones so they apply on EVERY start:
//   - translate/intl: suppress the "translate this page?" infobar (the --disable-features flag is unreliable across builds).
//   - session.restore_on_startup = 1 + a clean exit_type: Chromium persists session cookies across restarts and restores them without a
//     crash-restore prompt, so the manual VNC login survives into the subsequent headless bot run on the shared profile.
function seedChromiumPrefs(profile: string): void {
  try {
    const defaultDir = path.join(profile, 'Default');
    const prefsFile = path.join(defaultDir, 'Preferences');
    mkdirSync(defaultDir, { recursive: true });

    let prefs: Record<string, unknown> = {};
    if (existsSync(prefsFile)) {
      try {
        prefs = JSON.parse(readFileSync(prefsFile, 'utf8')) as Record<string, unknown>;
      } catch {
        prefs = {}; // corrupt Preferences → reseed from scratch
      }
    }

    const profileSection = (prefs.profile ?? {}) as Record<string, unknown>;
    const sessionSection = (prefs.session ?? {}) as Record<string, unknown>;

    prefs.translate = { enabled: false };
    prefs.translate_blocked_languages = ['de', 'en'];
    prefs.intl = { accept_languages: 'de,de-DE,en-US,en' };
    prefs.session = { ...sessionSection, restore_on_startup: 1 };
    prefs.profile = { ...profileSection, exit_type: 'Normal', exited_cleanly: true };

    writeFileSync(prefsFile, JSON.stringify(prefs), 'utf8');
  } catch {
    // best-effort — the --disable-features flag remains as fallback
  }
}

// Xvnc and the window manager hold no profile data: their whole process group gets SIGTERM. The kiosk
// Chromium is stopped with stopBrowserProcess (main process first, so it can flush its cookies).
function killVncProcesses(procs: Array<ChildProcess | undefined>): void {
  for (const proc of procs) {
    try {
      if (proc?.pid != null) process.kill(-proc.pid, 'SIGTERM');
    } catch {
      // Process may have already exited
    }
  }
}

// Wait until Xvnc has created its X11 socket (/tmp/.X11-unix/X<display>), i.e. the display
// is ready to accept clients. Condition-based (not a fixed sleep): returns as soon as the
// socket appears, or false on timeout / abort. Prevents the Chromium "Missing X server" race.
async function waitForXServer(display: number, timeoutMs: number, shouldAbort?: () => Error | null): Promise<boolean> {
  const socket = `/tmp/.X11-unix/X${display}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shouldAbort?.()) return false;
    if (existsSync(socket)) return true;
    await sleep(100);
  }
  return false;
}

// PIDs of any Xvnc bound to the given display: [] when pgrep positively reports none, or null when it could not determine (timeout / error /
// binary absent). Callers MUST treat null as "unknown", never as "free".
function xvncPids(display: number): number[] | null {
  try {
    const out = execFileSync('pgrep', ['-f', `Xvnc :${display}`], { encoding: 'utf-8', timeout: 2000 }).trim();
    return out ? out.split('\n').map(Number).filter(Number.isInteger) : [];
  } catch (err) {
    // Only pgrep's exit code 1 is a definitive "no match"; timeout / ENOENT / other → unknown.
    return (err as { status?: number }).status === 1 ? [] : null;
  }
}

// Remove an X display's stale lock + socket. A clean Xvnc exit removes them itself; a
// SIGKILLed one leaves them behind, and the stale lock blocks the next server on that display.
function cleanupXDisplayFiles(display: number): void {
  for (const f of [`/tmp/.X${display}-lock`, `/tmp/.X11-unix/X${display}`]) {
    try { if (existsSync(f)) unlinkSync(f); } catch { /* best-effort */ }
  }
}

// Forcibly free an X display before reuse: kill any Xvnc still bound to it (SIGTERM, then SIGKILL after a grace period), drop the stale
// lock/socket and confirm it is gone. Xvnc is spawned detached and outlives a server restart; a lingering server makes a new Xvnc refuse to start.
async function freeXDisplay(display: number): Promise<void> {
  const pids = xvncPids(display);
  // Unknown (pgrep timed out / errored): we cannot tell whether a server is bound, so leave the
  // lock/socket untouched — deleting a live server's files would strand it and make the new Xvnc
  // collide. The subsequent spawn surfaces a real error instead.
  if (pids === null) return;
  if (pids.length === 0) { cleanupXDisplayFiles(display); return; }

  console.warn(`[vnc] freeing stale X display :${display} (orphaned Xvnc from a prior run)`);
  for (const pid of pids) { try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ } }
  for (let i = 0; i < XVNC_TERM_GRACE_MS / XVNC_TERM_POLL_MS; i++) {
    const p = xvncPids(display);
    if (p !== null && p.length === 0) break;
    await sleep(XVNC_TERM_POLL_MS);
  }
  const survivors = xvncPids(display) ?? [];
  for (const pid of survivors) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
  if (survivors.length) await sleep(200);
  // Drop the lock/socket only once pgrep POSITIVELY confirms the display is free (empty, not
  // null) — never on an "unknown", and never while a wedged server still lingers.
  const remaining = xvncPids(display);
  if (remaining !== null && remaining.length === 0) cleanupXDisplayFiles(display);
}

// Spawn-failure capture shared by the display and kiosk starts (e.g. an install without the VNC stack): an 'error' listener keeps a spawn
// ENOENT from crashing the server; the first failure is kept in a plain flag and the waits bail out on it.
function spawnErrorTrap(): { onError: (name: string) => (e: NodeJS.ErrnoException) => void; error: () => Error | null } {
  let spawnError: Error | null = null;
  return {
    onError: (name) => (e) => {
      spawnError ??= new ApiError(503, `${name} konnte nicht gestartet werden (${e.code ?? e.message}). Ist der VNC-Stack (Xvnc, Chromium) installiert?`);
    },
    error: () => spawnError,
  };
}

// Release everything a session holds. Idempotent: every release fn no-ops for a resource that
// was never acquired, so it is safe however far a start got. Chromium is stopped FIRST and awaited (exit
// or grace period): it needs its display to write its cookies, so Xvnc and the window manager go only after.
async function teardownSession(workspace: string, entry: VncEntry): Promise<void> {
  entry.stopLoopWatch?.();
  if (entry.chromium) await stopBrowserProcess(entry.chromium);
  killVncProcesses([entry.xvnc, entry.wm]);
  removeVncToken(entry.session.token);
  clearVncToken(workspace);
  releaseVncSlot(workspace);
  releaseBrowserLock(workspace, 'vnc');
  sessions.delete(workspace);
}

// Bring up the display: Xvnc + window manager + noVNC token. No browser and no profile access,
// so a visible bot run can open its own window here while the user watches via noVNC.
async function bringUpDisplay(workspace: string): Promise<VncEntry> {
  // Cap total concurrent sessions (defense-in-depth against host resource exhaustion).
  // Idempotent: a workspace that already holds a slot may always re-acquire its own session.
  if (!getVncSlot(workspace) && vncSessionCount() >= MAX_VNC_SESSIONS) {
    throw new ApiError(503, `Maximale Anzahl gleichzeitiger Browser-Sitzungen (${MAX_VNC_SESSIONS}) erreicht. Bitte später erneut versuchen.`);
  }
  // Drop token files of a previous process before any display comes up
  purgeVncTokens();
  const trap = spawnErrorTrap();
  let session: VncSession | undefined;
  let xvnc: ChildProcess | undefined;
  let wm: ChildProcess | undefined;
  try {
    const { display, rfbPort } = allocateVncSlot(workspace);
    const cdpPort = CDP_BASE + (display - DISPLAY_START);
    session = { workspace, display, rfbPort, cdpPort, token: vncToken(workspace), status: 'starting' };

    // Free the display before reusing it: Xvnc survives a server restart, so a recycled display can still be held by an orphan whose stale
    // /tmp/.X<display>-lock makes the new Xvnc refuse to start ("Server is already active for display N").
    await freeXDisplay(display);

    xvnc = spawn(
      'Xvnc',
      [
        `:${display}`,
        // Below 768px wide kleinanzeigen.de serves its mobile layout: the page header is not rendered and the bot's login navigation times out.
        '-geometry', '1280x800',
        '-depth', '24',
        '-SecurityTypes', 'None',
        '-AlwaysShared',
        '-rfbport', String(rfbPort),
        // Bind RFB socket to loopback only; websockify connects via 127.0.0.1
        '-localhost', 'yes',
      ],
      { detached: true, stdio: 'ignore' },
    );
    xvnc.once('error', trap.onError('Xvnc'));

    // Tiny window manager: keeps the browser window maximized to the framebuffer and re-fits it
    // whenever noVNC (resize=remote) changes the Xvnc resolution, so the page always fills the
    // view with no black desktop border. matchbox has its own sleep to wait for the X server.
    wm = spawn(
      'sh',
      ['-c', 'sleep 1; exec matchbox-window-manager -use_titlebar no -use_cursor yes'],
      { detached: true, stdio: 'ignore', env: { ...process.env, DISPLAY: `:${display}` } },
    );
    wm.on('error', () => { /* optional window manager — ignore */ });

    // Wait for Xvnc's X11 socket before any browser connects: connecting before it exists
    // makes Chromium abort with "Missing X server or $DISPLAY".
    if (!(await waitForXServer(display, X_SERVER_READY_TIMEOUT_MS, trap.error))) {
      throw trap.error() ?? new ApiError(503, 'Anzeige (Xvnc) wurde nicht rechtzeitig bereit — bitte erneut versuchen.');
    }

    writeVncToken(session.token, rfbPort);
    session.status = 'ready';
    const entry: VncEntry = { session, xvnc, wm, kioskReady: false, loopResets: 0, lastProbeAt: 0, loopDetector: new LoginLoopDetector(), lastWindowSeenAt: Date.now() };
    sessions.set(workspace, entry);
    return entry;
  } catch (err) {
    killVncProcesses([xvnc, wm]);
    if (session) removeVncToken(session.token);
    clearVncToken(workspace);
    releaseVncSlot(workspace);
    sessions.delete(workspace);
    throw err;
  }
}

// An error page is only PROBED (the start page is loaded again to see whether it is a redirect loop)
// at most this often: a lasting error page (offline, blocked by Kleinanzeigen) must not make the
// browser hammer Kleinanzeigen and pull the page away from the user.
const LOOP_PROBE_MIN_INTERVAL_MS = 60_000;

/**
 * Watch the kiosk for the Kleinanzeigen login redirect loop ("zu oft weitergeleitet"). First time: clear only Kleinanzeigen/Auth0 site data
 * and reload the start page once. If it loops again, report it (the window offers a reset). The detector lives as long as the kiosk;
 * an error page already looked at is not reported again until the tab has left it.
 */
function watchForLoginLoop(workspace: string, entry: VncEntry): void {
  const { cdpPort } = entry.session;
  entry.stopLoopWatch?.();
  entry.stopLoopWatch = watchLoginLoop(cdpPort, (reason) => { void handleLoginLoop(workspace, entry, reason); }, { detector: entry.loopDetector });
}

async function handleLoginLoop(workspace: string, entry: VncEntry, reason: LoginLoopReason): Promise<void> {
  if (entry.loopResets > 0) {
    // Only a certain loop counts as "still looping"; an error page after the reset may be anything.
    if (reason === 'redirects') {
      setLoginLoop(workspace, 'stuck');
      console.warn(`[vnc] Login-Schleife besteht weiter nach dem Zurücksetzen (${workspace}) — Fenster bietet „Zurücksetzen und neu starten“`);
      return;
    }
  } else if (reason !== 'error-page' || Date.now() - entry.lastProbeAt >= LOOP_PROBE_MIN_INTERVAL_MS) {
    if (reason === 'error-page') entry.lastProbeAt = Date.now();
    try {
      const outcome = await resetLoginAfterLoop(entry.session.cdpPort, KA_START_URL, reason);
      if (outcome !== 'skipped') {
        entry.loopResets++;
        // The navigations counted so far belong to the attempt that was just reset.
        entry.loopDetector.resetNavigations();
        if (outcome === 'still-looping') {
          // The reload after the reset failed with the redirect error again: nothing left to try.
          setLoginLoop(workspace, 'stuck');
          console.warn(`[vnc] Login-Schleife (${reason}): auch nach dem Zurücksetzen der Login-Daten besteht sie weiter (${workspace}) — Fenster bietet „Zurücksetzen und neu starten“`);
        } else {
          setLoginLoop(workspace, 'recovered');
          console.warn(`[vnc] Login-Schleife erkannt (${reason}): Kleinanzeigen-Login-Daten zurückgesetzt, Startseite neu geladen (${workspace})`);
        }
      }
    } catch { /* kiosk gone or not reachable: nothing to heal */ }
  }
  if (sessions.get(workspace) === entry && entry.chromium) watchForLoginLoop(workspace, entry);
}

// Launch the kiosk (login) browser on an existing display. Caller holds the 'vnc' lock.
async function startKiosk(workspace: string, entry: VncEntry): Promise<void> {
  // Messaging shares the same browser-profile: stop it cleanly first, which marks its session 'browserless' (auto-restarts when VNC ends),
  // like the bot queue's stopForBot. Dynamic import avoids a circular dependency.
  try {
    const { stopForBot } = await import('@/lib/messaging/gateway');
    await stopForBot(workspace);
  } catch { /* messaging module/session may be absent */ }

  // Confirm the profile is free before launch (kills a leftover Chromium holding the
  // SingletonLock, clears stale locks). Locks-only — keeps the warm login session.
  try {
    await ensureProfileFreeForLaunch(workspace);
  } catch {
    // Best-effort — never block startup on this
  }

  // Tabs restored from the last run (a stale login page with an old `state`) are a dead end.
  // Session cookies are kept: with restore-on-startup they live in the cookie database.
  clearSessionRestoreFiles(workspace);
  clearLoginLoop(workspace);
  entry.loopResets = 0;
  entry.lastProbeAt = 0;
  entry.loopDetector = new LoginLoopDetector();
  const profile = loginProfilePath(workspace);
  seedChromiumPrefs(profile);
  const { display, cdpPort } = entry.session;
  const trap = spawnErrorTrap();
  // Optional env override to point at a specific Chromium binary in dev/test
  const chromium = spawn(
    process.env.CHROMIUM_BIN || 'chromium',
    [
      '--kiosk',
      `--user-data-dir=${profile}`,
      `--remote-debugging-port=${cdpPort}`,
      '--remote-debugging-address=127.0.0.1',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      // Without a running keyring/D-Bus (typical on headless LXC/servers) Chromium
      // otherwise stalls on the OS password store at startup → CDP never opens.
      '--password-store=basic',
      '--no-first-run',
      '--no-default-browser-check',
      '--lang=de',
      '--disable-features=Translate,TranslateUI',
      'about:blank',
    ],
    { detached: true, stdio: 'ignore', env: { ...process.env, DISPLAY: `:${display}` } },
  );
  chromium.once('error', trap.onError('Chromium'));
  entry.chromium = chromium;
  try {
    // Generous window for a COLD Chromium boot on slow/loaded hosts; a spawn failure bails
    // out within ~500ms instead of blocking the full timeout.
    // A DevTools endpoint that never answers is reported like the other start failures.
    await waitForCdp(cdpPort, CDP_COLD_START_TIMEOUT_MS, trap.error).catch((err: unknown) => {
      throw err instanceof ApiError ? err : new ApiError(503, err instanceof Error ? err.message : String(err));
    });
    // Chromium started blank: the start tab is opened now and every other (restored) tab closed. The tab
    // is found by target id — the start page redirects away from its own URL within moments.
    await openOnlyTab(cdpPort, KA_START_URL);
    entry.kioskReady = true;
    watchForLoginLoop(workspace, entry);
  } catch (err) {
    await stopBrowserProcess(chromium);
    entry.chromium = undefined;
    throw err;
  }
}

/**
 * Open the login window: display + kiosk browser. While a visible bot run owns the profile on
 * an existing display, returns that session as a viewer (the user watches the bot's browser).
 */
export function startVncLogin(workspace: string): Promise<VncSession> {
  return serialized(workspace, async () => {
    const existing = sessions.get(workspace);
    if (existing?.kioskReady) return existing.session;

    // The bot owns the profile: a kiosk would collide with its browser. On an existing display
    // the bot runs visibly → viewer; without one it runs headless → nothing to show.
    if (!acquireBrowserLock(workspace, 'vnc')) {
      if (existing) return existing.session;
      throw new ApiError(409, 'Der Bot läuft gerade für diesen Workspace — bitte nach dem Job erneut anmelden.');
    }

    let entry = existing;
    try {
      entry ??= await bringUpDisplay(workspace);
      entry.session.status = 'starting';
      await startKiosk(workspace, entry);
      entry.session.status = 'ready';
      startVncIdleReaper();
      return entry.session;
    } catch (err) {
      if (entry && !existing) {
        entry.session.status = 'error';
        await teardownSession(workspace, entry);
      } else {
        if (entry) entry.session.status = 'ready';
        releaseBrowserLock(workspace, 'vnc');
      }
      throw err;
    }
  });
}

/** Display only (no kiosk) for a visible bot run, which launches its own browser on it. */
export function startVncDisplay(workspace: string): Promise<VncSession> {
  return serialized(workspace, async () => (sessions.get(workspace) ?? await bringUpDisplay(workspace)).session);
}

/**
 * Make room for a visible bot run: hand a login done in the kiosk to messaging, then stop only
 * the kiosk browser. The display and the noVNC viewer stay up for the bot's own window.
 */
export function stopVncKiosk(workspace: string): Promise<void> {
  return serialized(workspace, async () => {
    const entry = sessions.get(workspace);
    if (!entry?.chromium) return;
    // The watcher first: it must not read the page of a browser that is being handed over and stopped as a "loop".
    entry.stopLoopWatch?.();
    await adoptKioskLogin(workspace);
    await stopBrowserProcess(entry.chromium);
    entry.chromium = undefined;
    entry.kioskReady = false;
    releaseBrowserLock(workspace, 'vnc');
  });
}

// Keep a login done in the kiosk: messaging reads and saves its cookies before it dies. Only when
// it is logged in (cheap local CDP check), so a bot job taking over the profile never waits for a
// network round-trip. Dynamic import avoids a circular dependency.
async function adoptKioskLogin(workspace: string): Promise<void> {
  if (!(await isVncLoggedIn(workspace))) return;
  clearLoginLoop(workspace);
  await import('@/lib/messaging/gateway')
    .then(m => m.adoptVncSession(workspace))
    .catch(() => { /* messaging module absent or adoption failed — teardown continues */ });
}

export function stopVncLogin(workspace: string): Promise<void> {
  // In line with the start steps: a stop must not overtake a start that is still bringing the session up.
  return serialized(workspace, async () => {
    const entry = sessions.get(workspace);
    if (!entry) return;

    await adoptKioskLogin(workspace);
    await teardownSession(workspace, entry);

    // The shared browser-profile is free again: parked messaging sessions reclaim it and deferred syncs repeat.
    releaseBrowserAndRetrySync();
  });
}
