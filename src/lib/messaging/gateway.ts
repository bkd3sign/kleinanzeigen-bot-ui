import { ApiError } from '@/lib/security/validation';
import { spawn, ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import WebSocket from 'ws';
import yaml from 'js-yaml';
import type { ConversationsResponse, ConversationDetail } from '@/types/message';
import { startResponder, resumeResponderNow } from './responder';
import { storeMessageCounts } from './message-counts';
import { ensureProfileFreeForLaunch, waitForProfileFree, detectBrowserBin, killOrphanedChromium, cleanBrowserProfile } from '@/lib/bot/browser-cleanup';
import {
  createCdpClient,
  sleep,
  waitForCondition,
  extractCookieObjectsFromCDP,
  waitForCdp,
  openPageSocket,
} from '@/lib/browser/cdp';
import { cookieHeader, type CdpCookie } from '@/lib/browser/cookies';
import { clearLoginLoop } from '@/lib/vnc/loop-state';
import { stopBrowserProcess } from '@/lib/browser/stop-browser';
import { STEALTH_ARGS, STEALTH_UA, injectStealthScript } from '@/lib/browser/stealth';
import { LOGIN_URL, MFA_CODE_INPUT_SELECTOR, dismissConsentBanner, fillLoginForm, fillInput, detectLoginState } from '@/lib/browser/login';
import { readMergedConfig } from '@/lib/yaml/config';
import { SESSION_FILE as COOKIE_FILE, writeSessionFile } from '@/lib/ka/management-api';
import { clearKaRefusal } from '@/lib/stats/sync-flight';
import { clearKaActionCooldown } from '@/lib/ka/action-cooldown';
import { parseRetryAfterSeconds } from '@/lib/ka/retry-after';
import {
  autoLoginDecision, loadProtection, readProtectionState, recordAutoLoginAttempt, recordAutoLoginFailure,
  updateProtectionState, MessagingPausedError, GatewayRateLimitError, GatewayBlockedError, GatewaySendUncertainError,
} from './protection';
import type { ProfileOwner } from './blocked-messages';
import {
  fetchInBrowser, fetchUserIdInBrowser, setBrowserCookies, renewKaSession, BrowserFetchOutcomeUnknownError,
  type BrowserFetchInit, type BrowserFetchResult,
} from './browser-fetch';

const GATEWAY_BASE = 'https://gateway.kleinanzeigen.de/messagebox/api';
const CDP_BASE_PORT = 9223;

// A live login promise settles within ~90s (bounded CDP/login timeouts). A session still 'starting'/'logging_in' past this has a dead
// driving promise (HMR reload, killed process, hung CDP call): it flips to 'error' so the frontend shows the login button.
const SESSION_START_TIMEOUT_MS = 180_000;

interface PersistedCookies {
  cookies: string;
  cookieJar?: CdpCookie[];
  userId: number;
  savedAt: number;
}

/** A browser's Kleinanzeigen cookies as header (HTTP requests) and with all attributes (re-injection). */
interface BrowserCookies {
  cookies: string;
  cookieJar: CdpCookie[];
}

async function readBrowserCookies(port: number): Promise<BrowserCookies> {
  const cookieJar = await extractCookieObjectsFromCDP(port);
  return { cookies: cookieHeader(cookieJar), cookieJar };
}

/**
 * Save cookies to disk so messaging can work without a browser. Called whenever a session becomes
 * ready, which also ends an earlier login-loop report: that hint is about a login that did not work.
 */
function saveCookiesToDisk(workspace: string, cookies: string, userId: number, cookieJar?: CdpCookie[]): void {
  clearLoginLoop(workspace);
  try {
    writeSessionFile(workspace, cookies, userId, cookieJar);
  } catch { /* non-critical — browser session still works */ }
}

/**
 * Build a browserless 'ready' session that serves messages over HTTP from cached cookies
 * (no Chromium of its own). Used for both the disk-cookie path and the warm-VNC-cookie path
 * so the session shape + persistence semantics live in one place.
 */
function readyCookieSession(workspace: string, cookies: string, userId: number, cookieJar?: CdpCookie[]): BrowserSession {
  return {
    proc: null,
    cdpPort: getCdpPort(workspace),
    cookies,
    cookieJar,
    userId,
    status: 'ready',
    startedAt: Date.now(),
  };
}

/**
 * Delete stale cookies from disk so ensureSession doesn't re-use them.
 */
function deleteCookiesFromDisk(workspace: string): void {
  const filePath = path.join(workspace, COOKIE_FILE);
  try { fs.unlinkSync(filePath); } catch { /* file already gone */ }
}

/**
 * Load cookies from disk. Returns null if file missing or unreadable.
 */
function loadCookiesFromDisk(workspace: string): PersistedCookies | null {
  const filePath = path.join(workspace, COOKIE_FILE);
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as PersistedCookies;
    if (data.cookies && data.userId) return data;
  } catch { /* file missing or corrupt */ }
  return null;
}

// Each workspace gets a unique messaging CDP port to avoid conflicts in multi-user mode.
// State lives on globalThis (survives HMR, consistent with src/lib/vnc/ports.ts) and a freed
// port is recycled, so the counter can't climb unbounded into the VNC CDP range (9300+).
const pg = globalThis as unknown as {
  __msgPorts?: Map<string, number>;
  __msgPortFree?: number[];
  __msgPortNext?: number;
};
if (!pg.__msgPorts) pg.__msgPorts = new Map<string, number>();
if (!pg.__msgPortFree) pg.__msgPortFree = [];
if (pg.__msgPortNext === undefined) pg.__msgPortNext = CDP_BASE_PORT;

function getCdpPort(workspace: string): number {
  const ports = pg.__msgPorts!;
  const existing = ports.get(workspace);
  if (existing !== undefined) return existing;
  const port = pg.__msgPortFree!.length > 0 ? pg.__msgPortFree!.shift()! : pg.__msgPortNext!++;
  ports.set(workspace, port);
  return port;
}

/** Release a workspace's messaging CDP port back to the free list (called on stopSession). */
function releaseCdpPort(workspace: string): void {
  const port = pg.__msgPorts!.get(workspace);
  if (port === undefined) return;
  pg.__msgPorts!.delete(workspace);
  pg.__msgPortFree!.push(port);
}

// Persistent browser session per workspace
interface BrowserSession {
  proc: ChildProcess | null;
  cdpPort: number;
  cookies: string;
  /** The same cookies with domain, path and flags (a fallback browser gets them back unchanged). */
  cookieJar?: CdpCookie[];
  userId: number | null;
  status: 'starting' | 'logging_in' | 'ready' | 'error' | 'browserless' | 'awaiting_mfa';
  error?: string;
  cdpWs?: WebSocket;
  // Timestamp when the session entered 'starting' — used by the watchdog to
  // detect a stuck start whose driving promise died without settling the status.
  startedAt: number;
  // Set while the browser was started only to get past a 403 (closes again after idle).
  onDemand?: boolean;
  idleTimer?: NodeJS.Timeout;
  launching?: Promise<LaunchOutcome>;
  /** The running access-token renewal (one at a time) and when the last one failed (retry throttle). */
  renewing?: Promise<boolean>;
  renewFailedAt?: number;
}

// Persist across HMR
const g = globalThis as unknown as {
  __msgSessions?: Map<string, BrowserSession>;
};
if (!g.__msgSessions) g.__msgSessions = new Map();

// Last on-demand browser launch per workspace, so a lasting block cannot start Chromium in a loop.
const gf = globalThis as unknown as { __msgFallbackLaunches?: Map<string, number> };
if (!gf.__msgFallbackLaunches) gf.__msgFallbackLaunches = new Map();

// Workspaces whose session ended by an expired login (see consumeSessionExpiry) and the boot-init guard.
const gx = globalThis as unknown as { __msgExpired?: Set<string>; __messagingInitDone?: boolean };
if (!gx.__msgExpired) gx.__msgExpired = new Set();



/**
 * Auto-detect user ID via profile API.
 */
export async function fetchUserId(cookies: string): Promise<number | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch('https://www.kleinanzeigen.de/m-mein-profil.json', {
      headers: { 'Cookie': cookies, 'Accept': 'application/json', 'User-Agent': STEALTH_UA },
      signal: controller.signal,
    });
    if (res.ok) {
      const profile = await res.json() as { userId?: string };
      if (profile.userId) return parseInt(profile.userId, 10);
    }
  } catch { /* profile fetch failed or aborted */ }
  finally { clearTimeout(timer); }
  return null;
}

/**
 * Expiry of the access_token JWT in epoch ms, decoded without a network call: 0 when the token is
 * missing, null when it cannot be read or carries no `exp` (then it counts as valid).
 */
export function accessTokenExpiry(cookies: string): number | null {
  const token = cookies.split('; ')
    .find(c => c.startsWith('access_token='))
    ?.slice('access_token='.length);
  if (!token) return 0;
  try {
    const raw = token.split('.')[1];
    const base64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(Buffer.from(base64, 'base64').toString('utf-8')) as { exp?: number };
    return payload.exp ? payload.exp * 1000 : null;
  } catch { return null; }
}

/** True if the access token is missing or expires within 30s. */
export function isAccessTokenExpired(cookies: string): boolean {
  const expiry = accessTokenExpiry(cookies);
  return expiry !== null && Date.now() >= expiry - 30_000;
}

/** Park a workspace in browserless mode (no own Chromium); API calls keep using cached cookies. */
function parkBrowserless(workspace: string, existing: BrowserSession | undefined): BrowserSession {
  const session: BrowserSession = existing ?? {
    proc: null,
    cdpPort: getCdpPort(workspace),
    cookies: '',
    userId: null,
    status: 'browserless',
    startedAt: Date.now(),
  };
  session.status = 'browserless';
  session.error = undefined;
  g.__msgSessions!.set(workspace, session);
  return session;
}

/**
 * Start a persistent browser session and log in automatically, on the shared browser profile (.temp/browser-profile) used by bot CLI and messaging.
 * With `cookieOnly: true` it only restores a session from valid disk cookies and NEVER logs in (GET /status); it may renew a ready session's
 * token (renewSession: never a password). A real login happens only on explicit user action (POST /status, the "Anmelden" button).
 */
export async function ensureSession(
  workspace: string,
  // automatic: not started by the user (responder, server start, after a bot job, inbox polling).
  // Such calls only run a password login when the protection settings and login guard allow it.
  opts: { cookieOnly?: boolean; automatic?: boolean } = {},
): Promise<BrowserSession> {
  const existing = g.__msgSessions!.get(workspace);
  // Ready, or browserless while a bot job owns the profile (API calls keep using the cached cookies, no
  // browser is launched for them). The access token is renewed ahead of time: in the background while it
  // is still valid, awaited once it has run out.
  if (existing && (existing.status === 'ready' || existing.status === 'browserless')) {
    if (isAccessTokenExpired(existing.cookies)) await renewSession(workspace, existing);
    else void renewSession(workspace, existing);
    return existing;
  }

  // If already starting, wait for it
  if (existing && (existing.status === 'starting' || existing.status === 'logging_in')) {
    for (let i = 0; i < 60; i++) {
      await sleep(1000);
      const session = g.__msgSessions!.get(workspace);
      if (session?.status === 'ready') return session;
      if (session?.status === 'error') throw loginFailedError(workspace, session.error || 'Login fehlgeschlagen');
      if (session?.status === 'browserless') return session;
      if (session?.status === 'awaiting_mfa') return session;
    }
    throw new Error('Browser-Start dauert zu lange');
  }

  // If awaiting MFA, return the session so the caller can handle it
  if (existing && existing.status === 'awaiting_mfa') {
    return existing;
  }

  // Try disk cookies before launching a browser (API-only mode)
  if (!existing || existing.status === 'error') {
    const persisted = loadCookiesFromDisk(workspace);
    if (persisted) {
      // The saved user id is enough: asking Kleinanzeigen again from Node can be blocked by its bot
      // protection, and an invalid session shows up on the first gateway call (401) anyway.
      const userId = persisted.userId;
      if (userId && !isAccessTokenExpired(persisted.cookies)) {
        const cookieSession = readyCookieSession(workspace, persisted.cookies, userId, persisted.cookieJar);
        g.__msgSessions!.set(workspace, cookieSession);
        return cookieSession;
      }
    }
  }

  // VNC holds the shared browser-profile (manual login / live view): a second Chromium on the same user-data-dir would collide, so the warm
  // cookies are read straight from the running VNC browser and messages are served in HTTP mode. Checked BEFORE the cookieOnly bail-out so
  // the passive GET path (page load) also auto-connects from the warm VNC session, not just the POST ("Anmelden").
  let vncCdpPort: number | undefined;
  let kioskActive = false;
  try {
    const mod = await import('@/lib/vnc/lifecycle'); // dynamic: avoids a circular dependency
    vncCdpPort = mod.getVncKioskPort(workspace);
    kioskActive = mod.isVncKioskActive(workspace);
  } catch { /* vnc module absent */ }
  if (vncCdpPort !== undefined || kioskActive) {
    // A kiosk that is still starting owns the profile too: wait for it. Read the VNC browser's cookies; if logged in, run as a ready cookie
    // session. cdpPort is the messaging placeholder port: the renewal re-resolves the live VNC port per workspace, so no port is pinned.
    try {
      if (vncCdpPort === undefined) throw new Error('kiosk not ready');
      const { cookies, cookieJar } = await readBrowserCookies(vncCdpPort);
      const userId = await resolveUserId(vncCdpPort, cookies, false);
      if (userId && !isAccessTokenExpired(cookies)) {
        const cookieSession = readyCookieSession(workspace, cookies, userId, cookieJar);
        saveCookiesToDisk(workspace, cookies, userId, cookieJar);
        g.__msgSessions!.set(workspace, cookieSession);
        return cookieSession;
      }
    } catch { /* VNC browser not reachable / not logged in → handle below */ }

    // VNC present but not logged in yet. GET (cookieOnly) must not launch anything → surface
    // as not_started so the page shows the connect prompt. POST stays browserless until the
    // user signs in via VNC; stopVncLogin → restartAllBrowserless revives us when VNC ends.
    if (opts.cookieOnly) {
      throw new MessagingPausedError('needs_login', 'Keine gültige Session — Login erforderlich');
    }
    return parkBrowserless(workspace, existing);
  }

  // Cookie-only mode (GET /status) with no VNC browser and no valid disk cookies: stop here
  // instead of launching a browser. The page stays 'not_started' until the user clicks
  // "Anmelden" (POST /status).
  if (opts.cookieOnly) {
    throw new MessagingPausedError('needs_login', 'Keine gültige Session — Login erforderlich');
  }

  // A bot job owns the shared profile: launching here would kill the job's browser through
  // ensureProfileFreeForLaunch. Stay browserless; restartAllBrowserless revives us when the queue drains.
  const { isQueueBusy } = await import('@/lib/bot/queue'); // dynamic: avoids a circular dependency
  if (isQueueBusy()) {
    return parkBrowserless(workspace, existing);
  }

  if (opts.automatic) {
    const now = Date.now();
    const decision = autoLoginDecision(readProtectionState(workspace).loginGuard, loadProtection(workspace), now);
    if (!decision.allowed) {
      if (decision.reason === 'cooldown') {
        throw new MessagingPausedError('login_failed', 'Automatische Anmeldung nach Fehlschlag pausiert', decision.nextAttemptAt);
      }
      throw decision.reason === 'daily_limit'
        ? new MessagingPausedError('daily_limit', 'Tageslimit für automatische Anmeldungen erreicht — bitte selbst anmelden')
        : new MessagingPausedError('needs_login', 'Anmeldung erforderlich — automatische Anmeldung ist ausgeschaltet');
    }
    await updateProtectionState(workspace, (s) => ({ ...s, loginGuard: recordAutoLoginAttempt(s.loginGuard, now) }));
  }

  // Clean up old session — SIGKILL for immediate death, same reason as stopForBot
  if (existing?.proc) {
    try { existing.proc.kill('SIGKILL'); } catch { /* fine */ }
  }

  const session: BrowserSession = {
    proc: null,
    cdpPort: getCdpPort(workspace),
    cookies: '',
    userId: null,
    status: 'starting',
    startedAt: Date.now(),
  };
  g.__msgSessions!.set(workspace, session);

  try {
    await launchMessagingBrowser(workspace, session);

    // Network.getAllCookies works on about:blank — no navigation needed
    await sleep(500);
    let { cookies, cookieJar } = await readBrowserCookies(session.cdpPort);
    let userId = await resolveUserId(session.cdpPort, cookies, true);
    // Chrome drops session cookies on restart, so the profile can lose a login the saved session still
    // holds: put the saved cookies back before falling back to a password login.
    const saved = !userId || isAccessTokenExpired(cookies) ? loadCookiesFromDisk(workspace) : null;
    if (saved?.cookieJar?.length && await setBrowserCookies(session.cdpPort, saved.cookieJar)) {
      ({ cookies, cookieJar } = await readBrowserCookies(session.cdpPort));
      userId = await resolveUserId(session.cdpPort, cookies, true);
    }

    if (userId) {
      if (!isAccessTokenExpired(cookies)) {
        // Already logged in from previous bot session with valid token
        session.cookies = cookies;
        session.cookieJar = cookieJar;
        session.userId = userId;
        session.status = 'ready';
        saveCookiesToDisk(workspace, cookies, userId, cookieJar);
        return session;
      }
      // JSESSIONID valid but access_token expired — navigate to KA to get fresh token without re-login
      try {
        // openPageSocket throws if the browser has no page tab → caught here → full login.
        const refreshWs = await openPageSocket(session.cdpPort);
        const refreshCdp = createCdpClient(refreshWs);
        await refreshCdp.send('Page.navigate', { url: 'https://www.kleinanzeigen.de/' });
        await sleep(3000);
        refreshWs.close();
        const fresh = await readBrowserCookies(session.cdpPort);
        if (!isAccessTokenExpired(fresh.cookies)) {
          session.cookies = fresh.cookies;
          session.cookieJar = fresh.cookieJar;
          session.userId = userId;
          session.status = 'ready';
          saveCookiesToDisk(workspace, fresh.cookies, userId, fresh.cookieJar);
          return session;
        }
      } catch { /* refresh failed, fall through to full login */ }
    }

    // Need to log in — use the bot's login credentials
    session.status = 'logging_in';
    const mergedConfig = readMergedConfig(workspace);
    const loginSection = mergedConfig.login as { username?: string; password?: string } | undefined;
    const creds = (loginSection?.username && loginSection?.password)
      ? { username: loginSection.username, password: loginSection.password }
      : null;
    if (!creds) {
      session.status = 'error';
      session.error = 'Keine Login-Daten in der Konfiguration. Bitte config.yaml prüfen.';
      throw new ApiError(409, session.error);
    }

    // Open a fresh CDP WebSocket for the login flow
    const ws = await openPageSocket(session.cdpPort);
    const cdp = createCdpClient(ws);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    // Stealth already registered via addScriptToEvaluateOnNewDocument above;
    // all future navigations in this browser process are covered
    await cdp.send('Page.navigate', { url: LOGIN_URL });
    await sleep(5000);

    // Dismiss GDPR consent banner before interacting with the form
    await dismissConsentBanner(cdp);

    // Fill credentials (email + optional password page)
    const loginResult = await fillLoginForm(cdp, creds.username, creds.password);
    if (!loginResult.success) {
      session.status = 'error';
      session.error = loginResult.error || 'Login fehlgeschlagen';
      try { ws.close(); } catch { /* fine */ }
      throw new ApiError(502, session.error);
    }

    // Determine where the login flow landed
    const state = await detectLoginState(cdp);
    if (state === 'mfa') {
      session.status = 'awaiting_mfa';
      session.cdpWs = ws;
      return session;
    }

    ws.close();

    // Re-extract cookies after login; the SSO redirect can take a few seconds, so poll.
    const { cookies: freshCookies, cookieJar: freshCookieJar, userId: freshUserId } = await waitForLoggedInSession(session.cdpPort);

    if (!freshUserId) {
      // Check where we ended up
      session.status = 'error';
      session.error = 'Login fehlgeschlagen — Cookies ungültig nach Anmeldung.';
      throw new ApiError(502, session.error);
    }

    session.cookies = freshCookies;
    session.cookieJar = freshCookieJar;
    session.userId = freshUserId;
    session.status = 'ready';
    saveCookiesToDisk(workspace, freshCookies, freshUserId, freshCookieJar);
    await updateProtectionState(workspace, (s) => ({ ...s, loginGuard: { ...s.loginGuard, failures: 0, lastFailureAt: 0 } }));
    // A user-initiated login ends a paused auto-responder right away instead of at its next 2-min re-check.
    if (!opts.automatic) resumeResponderNow(workspace);
    return session;
  } catch (err) {
    // Kill the Chromium this call started: a leftover headless browser keeps the shared
    // profile locked (blocks the VNC login) and stays alive now that nothing retries soon.
    killSessionBrowser(session);
    session.status = 'error';
    session.error = (err as Error).message;
    console.error('[messaging] Session start failed:', (err as Error).message);
    if (opts.automatic) {
      await updateProtectionState(workspace, (s) => ({ ...s, loginGuard: recordAutoLoginFailure(s.loginGuard, Date.now()) }));
      throw loginFailedError(workspace, session.error);
    }
    throw err;
  }
}

/** A failed login as the typed pause (409), with the retry time of the automatic-login cooldown. */
function loginFailedError(workspace: string, message: string): MessagingPausedError {
  const decision = autoLoginDecision(readProtectionState(workspace).loginGuard, loadProtection(workspace), Date.now());
  return new MessagingPausedError('login_failed', message, !decision.allowed && decision.reason === 'cooldown' ? decision.nextAttemptAt : undefined);
}

/** Stop a session's Chromium (spawned detached, in its own process group); see stopBrowserProcess. */
function killSessionBrowser(session: BrowserSession): void {
  clearTimeout(session.idleTimer);
  session.idleTimer = undefined;
  session.onDemand = false;
  if (!session.proc) return;
  const proc = session.proc;
  session.proc = null;
  void stopBrowserProcess(proc);
}

/**
 * Start the workspace's headless messaging Chromium on the shared profile: free the profile, spawn in its own process group (killSessionBrowser
 * can end the whole tree), wait for CDP and inject the stealth patches before any navigation. Used by ensureSession and the on-demand fallback browser.
 */
async function launchMessagingBrowser(workspace: string, session: BrowserSession): Promise<void> {
  const profileDir = path.join(workspace, '.temp', 'browser-profile');
  fs.mkdirSync(profileDir, { recursive: true });
  // Kill any Chromium holding the shared profile and POLL until the SingletonLock is actually
  // released before spawning (a slow-dying holder would make this launch collide). fullWipe
  // clears crash leftovers (tab restore, caches); cookies are never touched.
  await ensureProfileFreeForLaunch(workspace, { fullWipe: true });

  const proc = spawn(detectBrowserBin(), [
    ...STEALTH_ARGS,
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    `--remote-debugging-port=${session.cdpPort}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  session.proc = proc;

  proc.on('exit', () => {
    if (session.proc !== proc) return;  // killed on purpose (killSessionBrowser) or replaced
    // A ready session keeps serving from its cookies; only a start/login in progress fails.
    killSessionBrowser(session);
    const s = g.__msgSessions!.get(workspace);
    if (s === session && s.status !== 'browserless' && s.status !== 'ready') {
      s.status = 'error';
      s.error = 'Browser-Prozess beendet';
    }
  });

  await waitForCdp(session.cdpPort, 20000);

  // Inject stealth patches BEFORE any real navigation so Auth0 never sees an unpatched fingerprint
  const initWs = await openPageSocket(session.cdpPort);
  const initCdp = createCdpClient(initWs);
  await initCdp.send('Page.enable');
  await initCdp.send('Runtime.enable');
  await injectStealthScript(initCdp);
  initWs.close();
}

/** User id via the browser (its fingerprint passes the bot protection), else via Node. */
async function resolveUserId(cdpPort: number, cookies: string, navigate: boolean): Promise<number | null> {
  return (await fetchUserIdInBrowser(cdpPort, { navigate })) ?? (await fetchUserId(cookies));
}

const LOGIN_CONFIRM_ATTEMPTS = 5;
const LOGIN_CONFIRM_INTERVAL_MS = 3000;

/** After a login/MFA step, wait up to 15 s for the SSO redirect to finish instead of failing at once. */
async function waitForLoggedInSession(cdpPort: number): Promise<BrowserCookies & { userId: number | null }> {
  let read: BrowserCookies = { cookies: '', cookieJar: [] };
  let userId: number | null = null;
  for (let attempt = 0; attempt < LOGIN_CONFIRM_ATTEMPTS && !userId; attempt++) {
    await sleep(LOGIN_CONFIRM_INTERVAL_MS);
    read = await readBrowserCookies(cdpPort);
    userId = await resolveUserId(cdpPort, read.cookies, false);
  }
  return { ...read, userId };
}

/**
 * Take over the login from the running VNC browser before it is stopped (reuses the cookieOnly
 * path, which reads and saves its cookies), then end a paused auto-responder. Bounded so a slow
 * network never delays the VNC teardown (e.g. a bot job waiting for the profile) for long.
 */
export async function adoptVncSession(workspace: string): Promise<void> {
  // A parked (browserless/error) session would short-circuit ensureSession; drop it so the
  // kiosk's cookies are read. Sessions with their own browser or a start in progress stay.
  const parked = g.__msgSessions!.get(workspace);
  if (parked && !parked.proc && (parked.status === 'browserless' || parked.status === 'error')) {
    g.__msgSessions!.delete(workspace);
  }
  try {
    await Promise.race([
      ensureSession(workspace, { cookieOnly: true }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000)),
    ]);
    resumeResponderNow(workspace);
  } catch { /* not logged in in the VNC browser, or too slow — the next login attempt handles it */ }
}

/**
 * Stop the persistent browser session (used for auth errors / manual stop).
 */
export function stopSession(workspace: string): void {
  gx.__msgExpired!.delete(workspace); // a stop by the user (or a new login) is no expiry
  const session = g.__msgSessions!.get(workspace);
  if (!session) return;
  if (session.idleTimer) clearTimeout(session.idleTimer);
  if (session.proc) {
    try { session.proc.kill('SIGTERM'); } catch { /* fine */ }
  }
  if (session.cdpWs) {
    try { session.cdpWs.close(); } catch { /* fine */ }
  }
  g.__msgSessions!.delete(workspace);
  releaseCdpPort(workspace);
}

/**
 * Immediately kill messaging browser so the bot CLI can use the shared profile.
 * Bot has ABSOLUTE priority — messaging is downgraded to browserless mode where it keeps its
 * cookies for API calls and takes over the fresher login the bot job saves (renewSession).
 */
export async function stopForBot(workspace: string): Promise<void> {
  // The profile is taken: a fallback launched before it was no refusal of the next request, so the
  // 10-minute throttle must not outlive it (one relaunch per job).
  gf.__msgFallbackLaunches!.delete(workspace);
  const session = g.__msgSessions!.get(workspace);
  if (!session) {
    // No tracked session — but orphaned chromium might still be running
    // (e.g. after server restart where session tracking was lost)
    await killOrphanedChromium(workspace);
    cleanBrowserProfile(workspace);
    return;
  }

  // Close CDP WebSocket if open
  if (session.cdpWs) {
    try { session.cdpWs.close(); } catch { /* fine */ }
    session.cdpWs = undefined;
  }

  // Kill browser process group (detached: true enables this)
  killSessionBrowser(session);

  // Fallback: kill any remaining orphaned chromium using this profile
  await killOrphanedChromium(workspace);

  // Remove stale lock files so the bot's browser can acquire the profile
  cleanBrowserProfile(workspace);

  // Nothing to keep without a user id: drop it, so cookie-only/VNC reads start fresh.
  if (!session.userId) {
    g.__msgSessions!.delete(workspace);
    return;
  }
  // Preserve cookies in RAM, downgrade to browserless
  session.status = 'browserless';
  session.error = undefined;
}

/**
 * Restart messaging browser after bot finishes.
 * Uses dynamic import to avoid circular dependency with bot/queue.
 * If queue is still busy, does NOT restart yet — caller should retry later.
 */
export async function restartAfterBot(workspace: string): Promise<void> {
  const session = g.__msgSessions!.get(workspace);
  if (!session || session.status !== 'browserless') return;

  // Dynamic import to avoid circular dependency
  const { isQueueBusy, POST_JOB_SYNC_WAIT_MS } = await import('@/lib/bot/queue');
  if (isQueueBusy()) return;

  // A post-job launch may still be bringing its browser up for a waiting request: let it finish (bounded).
  if (session.launching) {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      session.launching.catch(() => undefined),
      new Promise((resolve) => { timer = setTimeout(resolve, POST_JOB_SYNC_WAIT_MS); }),
    ]);
    clearTimeout(timer);
    if (g.__msgSessions!.get(workspace) !== session || isQueueBusy()) return;  // stopped, or the next job took over
  }

  // A live on-demand browser may still be serving a request: hand it over as the ready session instead of
  // killing it mid-request. It closes by itself after FALLBACK_IDLE_MS without a request.
  if (session.proc && session.onDemand) {
    session.status = 'ready';
    session.error = undefined;
    touchOnDemandBrowser(workspace, session);
    return;
  }

  // Remove the browserless session so ensureSession starts fresh.
  killSessionBrowser(session);
  g.__msgSessions!.delete(workspace);

  // Re-establish browser session
  try {
    await ensureSession(workspace, { automatic: true });
  } catch {
    // Session will be in error state — frontend can show the error
  }
}

/**
 * Restart ALL messaging sessions stuck in browserless mode.
 * Called when the global bot queue empties — handles multi-user:
 * jobs from different workspaces may have stopped different sessions.
 */
export async function restartAllBrowserless(): Promise<void> {
  const { isQueueBusy } = await import('@/lib/bot/queue');
  if (isQueueBusy()) return;

  const workspaces = [...(g.__msgSessions?.keys() ?? [])];
  for (const workspace of workspaces) {
    const session = g.__msgSessions!.get(workspace);
    if (session?.status === 'browserless') {
      await restartAfterBot(workspace);
    }
  }
}

/**
 * Submit MFA code to the messaging browser that is awaiting 2FA input.
 * Fills the code input, clicks submit, waits for redirect, extracts fresh cookies.
 */
export async function submitMessagingMfa(
  workspace: string,
  code: string,
): Promise<{ success: boolean; error?: string }> {
  const session = g.__msgSessions!.get(workspace);
  if (!session || session.status !== 'awaiting_mfa') {
    return { success: false, error: 'Keine aktive MFA-Session für Messaging.' };
  }

  const ws = session.cdpWs;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    session.status = 'error';
    session.error = 'MFA-WebSocket nicht mehr verbunden.';
    return { success: false, error: session.error };
  }

  const cdp = createCdpClient(ws);

  try {
    // Fill the MFA code input via the shared helper
    const codeFilled = await fillInput(cdp, code, MFA_CODE_INPUT_SELECTOR);

    if (!codeFilled) {
      session.status = 'error';
      session.error = 'Code-Eingabefeld nicht gefunden. Bitte Messaging neu starten.';
      return { success: false, error: session.error };
    }

    await sleep(500);
    await cdp.evaluate(`document.querySelector('button[type="submit"], button[name="action"]')?.click()`);

    // Wait for redirect away from login page
    const success = await waitForCondition(async () => {
      const url = await cdp.evaluate('window.location.href') as string;
      return url.includes('kleinanzeigen.de') && !url.includes('login.kleinanzeigen.de');
    }, 30000);

    if (!success) {
      session.status = 'error';
      session.error = 'Login nach Code-Eingabe nicht erfolgreich — falscher Code?';
      try { ws.close(); } catch { /* fine */ }
      session.cdpWs = undefined;
      return { success: false, error: session.error };
    }

    // Close the CDP WebSocket used for MFA
    try { ws.close(); } catch { /* fine */ }
    session.cdpWs = undefined;

    // Extract fresh cookies and user ID; the SSO redirect can take a few seconds, so poll.
    const { cookies: freshCookies, cookieJar: freshCookieJar, userId: freshUserId } = await waitForLoggedInSession(session.cdpPort);

    if (!freshUserId) {
      session.status = 'error';
      session.error = 'Cookies ungültig nach MFA-Login.';
      return { success: false, error: session.error };
    }

    session.cookies = freshCookies;
    session.cookieJar = freshCookieJar;
    session.userId = freshUserId;
    session.status = 'ready';
    saveCookiesToDisk(workspace, freshCookies, freshUserId, freshCookieJar);
    await updateProtectionState(workspace, (s) => ({ ...s, loginGuard: { ...s.loginGuard, failures: 0, lastFailureAt: 0 } }));
    resumeResponderNow(workspace);
    return { success: true };
  } catch (err) {
    session.status = 'error';
    session.error = (err as Error).message;
    try { ws.close(); } catch { /* fine */ }
    session.cdpWs = undefined;
    return { success: false, error: session.error };
  }
}

/**
 * Get current session status for the frontend.
 */
export async function getMessagingStatus(workspace: string): Promise<{
  status: 'ready' | 'starting' | 'logging_in' | 'error' | 'not_started' | 'browserless' | 'awaiting_mfa';
  userId: number | null;
  error?: string;
}> {
  const existing = g.__msgSessions!.get(workspace);
  if (!existing) {
    return { status: 'not_started', userId: null };
  }

  // Watchdog: a start that has been stuck past the timeout has lost its driving
  // promise (HMR reload, killed process, hung CDP call). Flip it to 'error' so the
  // frontend stops polling and shows the login button instead of an endless spinner.
  if (
    (existing.status === 'starting' || existing.status === 'logging_in') &&
    Date.now() - existing.startedAt > SESSION_START_TIMEOUT_MS
  ) {
    if (existing.proc) {
      try { existing.proc.kill('SIGKILL'); } catch { /* already gone */ }
    }
    existing.status = 'error';
    existing.error = 'Anmeldung dauerte zu lange und wurde abgebrochen. Bitte erneut versuchen.';
  }

  return {
    status: existing.status,
    userId: existing.userId,
    error: existing.error,
  };
}

/** True while the workspace's session renews its access token (a failure is only final once that ended). */
export function isSessionRenewing(workspace: string): boolean {
  return g.__msgSessions!.get(workspace)?.renewing !== undefined;
}

/**
 * True once after the gateway ended the workspace's session because Kleinanzeigen rejected the token (the entry is deleted then,
 * so the status alone looks like a user stop). Reading clears the record.
 */
export function consumeSessionExpiry(workspace: string): boolean {
  return gx.__msgExpired!.delete(workspace);
}

/**
 * Auto-start messaging session for all workspaces with a browser profile.
 * Called once at server startup (like initScheduler).
 */
export function initMessaging(): void {
  // Once per process: the boot starter and the first /api/auth/me both call it, and a second start would
  // replace the responder state (and its pending replies).
  if (gx.__messagingInitDone) return;
  gx.__messagingInitDone = true;
  const botDir = process.env.BOT_DIR || process.cwd();
  const usersDir = path.join(botDir, 'users');

  // Collect workspaces that have messaging rules configured
  const workspaces: string[] = [];

  // Single-user mode: check root
  if (fs.existsSync(path.join(botDir, '.messaging-rules.yaml'))) {
    workspaces.push(botDir);
  }

  // Multi-user mode: check each user directory
  if (fs.existsSync(usersDir)) {
    for (const entry of fs.readdirSync(usersDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const ws = path.join(usersDir, entry.name);
        if (fs.existsSync(path.join(ws, '.messaging-rules.yaml'))) {
          workspaces.push(ws);
        }
      }
    }
  }

  if (workspaces.length === 0) return;

  // Auto-start the responder for workspaces with an active responder mode (KI auto/review or out-of-office): its first poll establishes the session
  // through the guarded automatic path, so a failed or disallowed login shows as a visible pause. Other workspaces start on-demand on /messages.
  for (const ws of workspaces) {
    const rulesPath = path.join(ws, '.messaging-rules.yaml');
    try {
      const rules = yaml.load(fs.readFileSync(rulesPath, 'utf-8')) as Record<string, string>;
      if (rules.mode === 'auto' || rules.mode === 'review' || rules.mode === 'out_of_office') {
        startResponder(ws, rules.mode as 'auto' | 'review' | 'out_of_office');
      }
    } catch { /* no config — skip, browser starts on-demand */ }
  }
}

// --- Gateway API methods ---

async function getSession(workspace: string): Promise<BrowserSession> {
  const session = await ensureSession(workspace, { automatic: true });
  // Browserless mode still has cached cookies for API calls
  if ((session.status === 'ready' || session.status === 'browserless') && session.userId) {
    return session;
  }
  if (session.status === 'awaiting_mfa') {
    throw new MessagingPausedError('mfa', 'MFA erforderlich — Bitte den MFA-Code eingeben.');
  }
  throw new MessagingPausedError('needs_login', 'Messaging-Session nicht bereit');
}

const FALLBACK_IDLE_MS = 2 * 60_000;
const FALLBACK_MIN_INTERVAL_MS = 10 * 60_000;

// An expected state, not a server error: 409 + needs_login, so routes answer with the reason and the
// responder pauses (typed, independent of the wording).
function sessionExpired(workspace: string): never {
  stopSession(workspace);
  gx.__msgExpired!.add(workspace); // after stopSession, which clears the record of a user stop
  deleteCookiesFromDisk(workspace);
  throw new MessagingPausedError('needs_login', 'Kleinanzeigen-Session abgelaufen. Seite neu laden zum Re-Login.');
}

/** A rejected token ends the session (after renewSession could not help, see gatewayFetch). */
function checkGatewayResponse(workspace: string, response: Response, viaBrowser: boolean): Response {
  if (isAuthRejection({ response, viaBrowser })) sessionExpired(workspace);
  if (response.status === 429) {
    throw new GatewayRateLimitError(parseRetryAfterSeconds(response.headers.get('retry-after')));
  }
  if (!response.ok) throw new ApiError(502, `Gateway API Fehler: ${response.status} ${response.statusText}`);
  return response;
}

function browserResponse(r: BrowserFetchResult): Response {
  // 204/205/304 must not carry a body: new Response('', { status: 204 }) throws.
  const noBody = r.status === 204 || r.status === 205 || r.status === 304;
  const headers = r.contentType ? { 'Content-Type': r.contentType } : undefined;
  return new Response(noBody ? null : r.body, { status: r.status, statusText: r.statusText, headers });
}

/** A browser already running for this workspace: the messaging browser, else the user's VNC browser. */
async function liveBrowser(workspace: string, session: BrowserSession): Promise<{ port: number; own: boolean } | undefined> {
  if (session.proc) return { port: session.cdpPort, own: true };
  try {
    const port = (await import('@/lib/vnc/lifecycle')).getVncKioskPort(workspace);
    return port === undefined ? undefined : { port, own: false };
  } catch { return undefined; }
}

/** The VNC kiosk runs or is starting: it owns the shared profile, no second Chromium may be launched. */
async function isKioskActive(workspace: string): Promise<boolean> {
  try {
    return (await import('@/lib/vnc/lifecycle')).isVncKioskActive(workspace);
  } catch { return false; }
}

type LaunchOutcome = 'launched' | 'profile-busy' | 'throttled' | 'failed';

/**
 * Start a short-lived headless browser on the logged-in profile with the session's cookies — never a password login. Skipped while a bot job
 * or the VNC kiosk owns the profile (`profile-busy`); in the post-job phase it first waits for the bot's Chromium to exit. A 403 fallback
 * launches at most once per 10 minutes (`throttled`); a `renewal` launch has its own throttle (renewSession).
 */
function launchOnDemandBrowser(workspace: string, session: BrowserSession, opts: { renewal?: boolean } = {}): Promise<LaunchOutcome> {
  if (session.launching) return session.launching;  // fallback and renewal share one launch
  if (session.proc && session.onDemand) return Promise.resolve('launched');  // a concurrent request already started it
  // Registered synchronously, before any await: every concurrent caller joins the same outcome.
  const launch = runOnDemandLaunch(workspace, session, opts);
  const clear = () => { if (session.launching === launch) session.launching = undefined; };
  session.launching = launch;
  launch.then(clear, clear);
  return launch;
}

async function runOnDemandLaunch(workspace: string, session: BrowserSession, opts: { renewal?: boolean }): Promise<LaunchOutcome> {
  // dynamic: avoids a circular dependency
  const { isQueueBusy, isPostJobPhaseOf } = await import('@/lib/bot/queue');
  const postJob = isQueueBusy() && isPostJobPhaseOf(workspace);
  if (isQueueBusy() && !postJob) return 'profile-busy';
  // The VNC kiosk owns the profile, and so does a bot job (a browserless session): a launch would kill them.
  // After this workspace's own job no bot command uses the profile any more, so its parked session may launch.
  if ((session.status === 'browserless' && !postJob) || await isKioskActive(workspace)) return 'profile-busy';
  // After this workspace's own job the throttle does not apply: that request was never a refusal.
  if (!opts.renewal && !postJob && Date.now() - (gf.__msgFallbackLaunches!.get(workspace) ?? 0) < FALLBACK_MIN_INTERVAL_MS) return 'throttled';
  if (postJob) {
    // The bot's Chromium may still be flushing: never kill it, wait for it to exit.
    if (!await waitForProfileFree(workspace, 5000)) return 'profile-busy';
    // The slot may have passed to the next job (or the login window opened) meanwhile: launching now would kill it.
    if ((isQueueBusy() && !isPostJobPhaseOf(workspace)) || await isKioskActive(workspace)) return 'profile-busy';
  }
  // A session stopped meanwhile gave its port back: it may belong to another workspace's browser by now.
  if (!isCurrentSession(workspace, session)) return 'failed';
  if (!opts.renewal && !postJob) gf.__msgFallbackLaunches!.set(workspace, Date.now());
  try {
    await launchMessagingBrowser(workspace, session);
    if (!isCurrentSession(workspace, session)) throw new Error('session stopped during the launch');
    session.onDemand = true;
    // Saved cookies go back exactly as they were. Without them (older session file) the profile's
    // own cookies stay untouched: re-creating them from the flattened header would duplicate
    // host-only Auth0 cookies.
    if (!session.cookieJar || await setBrowserCookies(session.cdpPort, session.cookieJar)) return 'launched';
  } catch (err) {
    console.warn(`[messaging] fallback browser launch failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  killSessionBrowser(session);
  return 'failed';
}

const lastNotUsedReason = new Map<string, string>();

/** One warning per workspace for identical consecutive reasons; a served request resets it. */
function logFallbackNotUsed(workspace: string, reason: string): void {
  if (lastNotUsedReason.get(workspace) === reason) return;
  lastNotUsedReason.set(workspace, reason);
  console.warn(`[messaging] fallback browser not used: ${reason}`);
}

/** Keep an on-demand browser alive while it is used; close it after 2 minutes without a request. */
function touchOnDemandBrowser(workspace: string, session: BrowserSession): void {
  if (!session.onDemand) return;
  if (session.idleTimer) clearTimeout(session.idleTimer);
  session.idleTimer = setTimeout(() => {
    if (g.__msgSessions!.get(workspace) === session) killSessionBrowser(session);
  }, FALLBACK_IDLE_MS);
  session.idleTimer.unref?.();
}

// The access token lives about 60 minutes: renew it this long before it runs out. After a failed
// renewal the next try waits RENEW_RETRY_MS (the responder polls every few seconds).
const RENEW_AHEAD_MS = 10 * 60_000;
const RENEW_RETRY_MS = 5 * 60_000;

/**
 * Keep the session's access token fresh without a password login. Due when it expires within RENEW_AHEAD_MS, or `force` (Kleinanzeigen rejected
 * it with a 401). A fresher saved login (bot job, VNC login) is taken over at once; a browser renewal runs one at a time per session and waits
 * RENEW_RETRY_MS after a failure. Resolves true when the session holds a fresher token. Never throws.
 */
function renewSession(workspace: string, session: BrowserSession, opts: { force?: boolean } = {}): Promise<boolean> {
  const expiry = accessTokenExpiry(session.cookies);
  // A token without a readable expiry counts as valid (isAccessTokenExpired): only a 401 renews it.
  if (!opts.force && (expiry === null || expiry - Date.now() > RENEW_AHEAD_MS)) return Promise.resolve(true);
  const before = expiry ?? 0;
  if (session.renewing) return session.renewing;
  if (adoptSavedSession(workspace, session, before)) return Promise.resolve(true);
  // Without a user nothing can be renewed; while browserless a bot job owns the profile (its saved
  // login is taken over above).
  if (!session.userId || session.status !== 'ready') return Promise.resolve(false);
  if (Date.now() - (session.renewFailedAt ?? 0) < RENEW_RETRY_MS) return Promise.resolve(false);
  const run = renewInBrowser(workspace, session, session.userId, before)
    .catch(() => false)
    .then((renewed) => {
      session.renewFailedAt = renewed ? undefined : Date.now();
      if (!renewed) console.warn('[messaging] Session renewal failed, next try in 5 min; a login is needed if the session has ended');
      return renewed;
    })
    .finally(() => { session.renewing = undefined; });
  session.renewing = run;
  return run;
}

/** A token that outlives `before` (the one it would replace) and is not about to expire itself. */
function isFresherToken(cookies: string, before: number): boolean {
  const expiry = accessTokenExpiry(cookies);
  return expiry !== null && expiry > before && !isAccessTokenExpired(cookies);
}

function adoptCookies(session: BrowserSession, cookies: string, cookieJar: CdpCookie[] | undefined, userId: number, source: string): void {
  session.cookies = cookies;
  session.cookieJar = cookieJar;
  session.userId = userId;
  console.info(`[messaging] Session renewed (${source}), valid until ${new Date(accessTokenExpiry(cookies) ?? 0).toISOString()}`);
}

/** Take over the saved login when a bot job or a login wrote a fresher one for the same account. */
function adoptSavedSession(workspace: string, session: BrowserSession, before: number): boolean {
  const saved = loadCookiesFromDisk(workspace);
  if (!saved || (session.userId !== null && saved.userId !== session.userId) || !isFresherToken(saved.cookies, before)) return false;
  adoptCookies(session, saved.cookies, saved.cookieJar, saved.userId, 'saved session');
  return true;
}

/**
 * A running browser (own or VNC) reloads Kleinanzeigen, else a short-lived headless browser on the
 * free profile with the saved cookies; the fresher token of the same account is kept and saved.
 */
async function renewInBrowser(workspace: string, session: BrowserSession, userId: number, before: number): Promise<boolean> {
  if (session.launching) await session.launching;
  let live = await liveBrowser(workspace, session);
  if (!live && await launchOnDemandBrowser(workspace, session, { renewal: true }) === 'launched') live = { port: session.cdpPort, own: true };
  if (!live) return false;
  try {
    if (!await renewKaSession(live.port, { navigate: live.own })) return false;
    const read = await readBrowserCookies(live.port);
    if (!isFresherToken(read.cookies, before) || !isCurrentSession(workspace, session)) return false;
    // Only the same account: someone may have logged into another one in the VNC browser.
    if (await resolveUserId(live.port, read.cookies, false) !== userId) return false;
    if (!isCurrentSession(workspace, session)) return false;
    adoptCookies(session, read.cookies, read.cookieJar, userId, live.own ? 'browser' : 'VNC browser');
    saveCookiesToDisk(workspace, read.cookies, userId, read.cookieJar);
    return true;
  } finally {
    touchOnDemandBrowser(workspace, session);
  }
}

/** The session is still the workspace's registered one and owns its port (not stopped, port not recycled). */
function isCurrentSession(workspace: string, session: BrowserSession): boolean {
  return g.__msgSessions!.get(workspace) === session && pg.__msgPorts!.get(workspace) === session.cdpPort;
}

/**
 * fetchInBrowser for gatewayFetch: an unknown outcome (request dispatched, result lost) acts like
 * "no browser" for GET, but never falls back to another transport for non-GET (duplicate send).
 */
async function fetchInBrowserSafely(
  port: number, url: string, init: BrowserFetchInit, opts: { navigate: boolean },
): Promise<BrowserFetchResult | null> {
  try {
    return await fetchInBrowser(port, url, init, opts);
  } catch (err) {
    if (!(err instanceof BrowserFetchOutcomeUnknownError)) throw err;
    if ((init.method ?? 'GET').toUpperCase() !== 'GET') throw new GatewaySendUncertainError();
    return null;
  }
}

/**
 * Gateway request in three steps: through a browser that already runs, else from Node with the stored cookies. A Node 403 is ambiguous (expired
 * or blocked), so it is retried once through an on-demand browser; without any browser it is a transient block, cookies stay. A rejected token
 * (401, or 403 through a browser) is renewed once and the request repeated (safe, as a rejected request was not carried out); only then the session counts as expired.
 */
export async function gatewayFetch(url: string, workspace: string, options?: RequestInit): Promise<Response> {
  const session = await getSession(workspace);
  const request: KaRequest = {
    method: options?.method,
    headers: options?.headers as Record<string, string> | undefined,
    body: typeof options?.body === 'string' ? options.body : undefined,
  };
  const used = session.cookies;
  const first = await gatewayAttempt(url, workspace, session, request, true);
  if (!isAuthRejection(first)) return checkGatewayResponse(workspace, first.response, first.viaBrowser);
  // Another request may have renewed the token meanwhile: then only repeat with the new one.
  if (session.cookies === used && !await renewSession(workspace, session, { force: true })) sessionExpired(workspace);
  const second = await gatewayAttempt(url, workspace, session, request, true);
  return checkGatewayResponse(workspace, second.response, second.viaBrowser);
}

/** A request to Kleinanzeigen; `timeoutMs` bounds the whole call (a user waits for the answer). */
export interface KaRequest extends BrowserFetchInit {
  timeoutMs?: number;
  /** CDP port of a browser that already runs for this workspace; a GET is answered by it first (see viaRunningBrowser). */
  browserPort?: number;
}

/**
 * A request to Kleinanzeigen's own endpoints (ad list, actions) with the workspace's login, through the transport of gatewayFetch, including one
 * token renewal on a rejection; the caller reads the answer (nothing is marked expired). null when there is no usable session. Throws GatewayBlockedError
 * when Kleinanzeigen refused Node and no browser could repeat the request, and an Error when `timeoutMs` ran out.
 */
export async function kaSessionFetch(workspace: string, url: string, request: KaRequest): Promise<Response | null> {
  const run = (async (): Promise<Response | null> => {
    if (request.browserPort !== undefined) {
      const answered = await viaRunningBrowser(workspace, url, request, request.browserPort);
      if (answered) return answered;
    }
    const current = g.__msgSessions!.get(workspace);
    if (current?.status === 'starting' || current?.status === 'logging_in') return null;
    return sessionRequest(workspace, url, request);
  })();
  if (!request.timeoutMs) return run;
  const deadline = Promise.withResolvers<never>();
  const timer = setTimeout(() => deadline.reject(new Error('Kleinanzeigen request timed out')), request.timeoutMs);
  try {
    return await Promise.race([run, deadline.promise]);
  } finally {
    clearTimeout(timer);
  }
}

async function sessionRequest(workspace: string, url: string, request: KaRequest): Promise<Response | null> {
  let session: BrowserSession;
  try {
    session = await ensureSession(workspace, { cookieOnly: true });
  } catch {
    return null;
  }
  if (!session.userId || (session.status !== 'ready' && session.status !== 'browserless')) return null;
  const used = session.cookies;
  const first = await gatewayAttempt(url, workspace, session, request, false);
  if (!isAuthRejection(first)) return served(workspace, first.response);
  if (session.cookies === used && !await renewSession(workspace, session, { force: true })) return first.response;
  return served(workspace, (await gatewayAttempt(url, workspace, session, request, false)).response);
}

/**
 * A 2xx JSON answer from www.kleinanzeigen.de (ad list, actions): a refusal of the sync and of the actions is
 * over. A 2xx HTML page is a login or block page, no success. Messages run on gateway.kleinanzeigen.de, a
 * different host — their success says nothing about a www refusal.
 */
function served(workspace: string, response: Response): Response {
  if (response.ok && (response.headers.get('content-type') ?? '').includes('json')) {
    clearKaRefusal(workspace);
    clearKaActionCooldown(workspace);
  }
  return response;
}

/**
 * GET through a browser that already runs for this workspace (the bot job's own Chromium): its tab on
 * www.kleinanzeigen.de is never steered. null without such a tab or a usable answer → the normal transport.
 */
async function viaRunningBrowser(workspace: string, url: string, request: KaRequest, port: number): Promise<Response | null> {
  if ((request.method ?? 'GET').toUpperCase() !== 'GET') return null;
  const init: BrowserFetchInit = { method: request.method, headers: { 'Accept': 'application/json', ...request.headers } };
  try {
    const result = await fetchInBrowserSafely(port, url, init, { navigate: false });
    return result ? served(workspace, browserResponse(result)) : null;
  } catch {
    return null;
  }
}

interface GatewayAnswer { response: Response; viaBrowser: boolean }

/** 401 always means a rejected token; a 403 only when it came through a real browser (no bot block there). */
function isAuthRejection(answer: GatewayAnswer): boolean {
  return answer.response.status === 401 || (answer.viaBrowser && answer.response.status === 403);
}

/** One request with the session's current cookies (and, for the gateway, its token as Bearer), see gatewayFetch. */
async function gatewayAttempt(url: string, workspace: string, session: BrowserSession, request: KaRequest, bearer: boolean): Promise<GatewayAnswer> {
  // A renewal reloads the browser's Kleinanzeigen tab (or launches one): an in-page request there
  // would lose its page, and the renewed token is the one to send.
  if (session.renewing) await session.renewing;
  const accessToken = bearer
    ? session.cookies.split('; ').find(c => c.startsWith('access_token='))?.split('=').slice(1).join('=')
    : undefined;
  const init: BrowserFetchInit = {
    method: request.method,
    headers: {
      'Accept': 'application/json',
      ...request.headers,
      ...(accessToken ? { 'Authorization': `Bearer ${accessToken}` } : {}),
    },
    body: request.body,
  };

  if (session.launching) await session.launching;
  const live = await liveBrowser(workspace, session);
  if (live) {
    const viaLive = await fetchInBrowserSafely(live.port, url, init, { navigate: live.own });
    if (viaLive) {
      touchOnDemandBrowser(workspace, session);
      return { response: browserResponse(viaLive), viaBrowser: true };
    }
  }

  const response = await fetch(url, {
    method: init.method,
    body: init.body,
    // The session's (possibly just renewed) cookies and our browser identity always win over caller headers.
    headers: { ...init.headers, 'Cookie': session.cookies, 'User-Agent': STEALTH_UA },
    signal: request.timeoutMs ? AbortSignal.timeout(request.timeoutMs) : undefined,
  });
  if (response.status !== 403) return { response, viaBrowser: false };

  let busyOwner: ProfileOwner | undefined;
  if (live) {
    // The login window is up but has no Kleinanzeigen tab: it cannot take the request (whatever the bot queue does).
    if (!live.own) busyOwner = 'login-window';
  } else {
    const outcome = await launchOnDemandBrowser(workspace, session);
    if (outcome === 'launched') {
      const viaOnDemand = await fetchInBrowserSafely(session.cdpPort, url, init, { navigate: true });
      touchOnDemandBrowser(workspace, session);
      if (viaOnDemand) {
        lastNotUsedReason.delete(workspace);
        return { response: browserResponse(viaOnDemand), viaBrowser: true };
      }
    } else if (outcome === 'profile-busy') {
      busyOwner = await profileOwner(workspace);
    }
  }
  if (busyOwner) {
    logFallbackNotUsed(workspace, `profile busy (${busyOwner})`);
    throw new GatewayBlockedError('profile-busy', busyOwner);
  }
  logFallbackNotUsed(workspace, 'refused');
  // Only an active throttle tells when the next attempt is made.
  const throttleEnd = (gf.__msgFallbackLaunches!.get(workspace) ?? 0) + FALLBACK_MIN_INTERVAL_MS;
  throw new GatewayBlockedError('refused', undefined, throttleEnd > Date.now() ? throttleEnd : undefined);
}

/** Who holds the shared profile: a bot job (also a visible run in the login window) or the login window itself. */
async function profileOwner(workspace: string): Promise<ProfileOwner> {
  const { isQueueBusy } = await import('@/lib/bot/queue'); // dynamic: avoids a circular dependency
  return isQueueBusy() || !await isKioskActive(workspace) ? 'bot' : 'login-window';
}

export async function listConversations(workspace: string, page = 0, size = 25): Promise<ConversationsResponse> {
  const session = await getSession(workspace);
  const response = await gatewayFetch(
    `${GATEWAY_BASE}/users/${session.userId}/conversations?page=${page}&size=${size}`,
    workspace,
  );
  const answer: ConversationsResponse = await response.json();
  // The first page's header carries the totals; a page of the list adds nothing
  if (page === 0) await storeMessageCounts(workspace, session.userId, answer);
  return answer;
}

export async function getConversation(workspace: string, conversationId: string): Promise<ConversationDetail> {
  const session = await getSession(workspace);
  const response = await gatewayFetch(
    `${GATEWAY_BASE}/users/${session.userId}/conversations/${encodeURIComponent(conversationId)}?warnPhoneNumber=true&warnEmail=true&warnBankDetails=true`,
    workspace,
  );
  return response.json();
}

export async function sendMessage(workspace: string, conversationId: string, text: string): Promise<unknown> {
  const session = await getSession(workspace);
  const response = await gatewayFetch(
    `${GATEWAY_BASE}/users/${session.userId}/conversations/${encodeURIComponent(conversationId)}?warnPhoneNumber=true&warnEmail=true&warnBankDetails=true`,
    workspace,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: text }),
    },
  );
  // 204 No Content = success, no body to parse
  if (response.status === 204) return { success: true };
  return response.json();
}
