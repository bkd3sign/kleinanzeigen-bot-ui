import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { state, spawnStub, browser } = vi.hoisted(() => {
  const { EventEmitter } = require('events') as typeof import('events');
  const s = { spawned: 0, queueBusy: false, postJobWs: null as string | null, order: [] as string[], vncPort: undefined as number | undefined, kioskActive: false, browserUserId: 42 as number | null, browserJar: [] as Array<{ name: string; value: string; domain: string; path: string }> };
  return {
    state: s,
    spawnStub: () => {
      s.spawned++;
      return Object.assign(new EventEmitter(), { pid: 515151, kill: () => true, stdout: new EventEmitter(), stderr: new EventEmitter() });
    },
    browser: {
      fetchInBrowser: vi.fn(),
      setBrowserCookies: vi.fn(async () => true),
      renewKaSession: vi.fn(async () => true),
      UnknownError: class extends Error {},
    },
  };
});

vi.mock('child_process', () => {
  const mod = { spawn: spawnStub, execFile: vi.fn(), execFileSync: vi.fn(), execSync: vi.fn() };
  return { ...mod, default: mod };
});
vi.mock('@/lib/bot/browser-cleanup', () => ({
  ensureProfileFreeForLaunch: vi.fn(async () => { state.order.push('ensure'); return true; }),
  waitForProfileFree: vi.fn(async () => true),
  detectBrowserBin: () => '/usr/bin/chromium',
  killOrphanedChromium: vi.fn(),
  cleanBrowserProfile: vi.fn(),
}));
vi.mock('@/lib/browser/cdp', async (orig) => ({
  ...(await orig<typeof import('@/lib/browser/cdp')>()),
  waitForCdp: async () => {},
  openPageSocket: async () => ({ close: () => {} }),
  createCdpClient: () => ({ send: async () => ({}), evaluate: async () => undefined }),
  extractCookieObjectsFromCDP: async () => state.browserJar,
}));
vi.mock('@/lib/browser/stealth', async (orig) => ({ ...(await orig<typeof import('@/lib/browser/stealth')>()), injectStealthScript: async () => {} }));
vi.mock('../browser-fetch', () => ({
  fetchInBrowser: browser.fetchInBrowser,
  fetchUserIdInBrowser: async () => state.browserUserId,
  setBrowserCookies: browser.setBrowserCookies,
  renewKaSession: browser.renewKaSession,
  BrowserFetchOutcomeUnknownError: browser.UnknownError,
}));
vi.mock('@/lib/bot/queue', () => ({ isQueueBusy: () => state.queueBusy, isPostJobPhaseOf: (ws: string) => ws === state.postJobWs, POST_JOB_SYNC_WAIT_MS: 30_000 }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncKioskPort: () => state.vncPort, isVncKioskActive: () => state.kioskActive }));
vi.mock('../responder', () => ({ startResponder: vi.fn(), resumeResponderNow: vi.fn() }));
vi.mock('@/lib/stats/sync-flight', () => ({ clearKaRefusal: vi.fn() }));
vi.mock('@/lib/ka/action-cooldown', () => ({ clearKaActionCooldown: vi.fn() }));

import { listConversations, sendMessage, stopSession, stopForBot, restartAfterBot, ensureSession, accessTokenExpiry, kaSessionFetch } from '../gateway';
import { waitForProfileFree } from '@/lib/bot/browser-cleanup';
import type { GatewayBlockedError } from '../protection';
import { SESSION_FILE } from '@/lib/ka/management-api';
import { clearKaRefusal } from '@/lib/stats/sync-flight';
import { clearKaActionCooldown } from '@/lib/ka/action-cooldown';

const PAGE = { conversations: [], _meta: { numFound: 0 } };
const ok = { status: 200, statusText: 'OK', body: JSON.stringify(PAGE) };
const forbidden = { status: 403, statusText: 'Forbidden', body: '' };

/** Cookies whose access token expires in `seconds` (default: one hour). */
function validCookies(seconds = 3600): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `access_token=${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + seconds })}.sig; JSESSIONID=abc`;
}

const jarOf = (cookies: string) => cookies.split('; ').map((pair) => {
  const eq = pair.indexOf('=');
  return { name: pair.slice(0, eq), value: pair.slice(eq + 1), domain: '.kleinanzeigen.de', path: '/' };
});

const tokenOf = (cookies: string) => cookies.split('; ')[0].slice('access_token='.length);
const saveSession = (cookies: string) => fs.writeFileSync(cookieFile(), JSON.stringify({ cookies, cookieJar: jarOf(cookies), userId: 42, savedAt: Date.now() }));

let workspace: string;
let killSpy: ReturnType<typeof vi.spyOn>;
let fetchSpy: ReturnType<typeof vi.fn>;
const cookieFile = () => path.join(workspace, SESSION_FILE);

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'msg-fallback-'));
  fs.mkdirSync(path.dirname(cookieFile()), { recursive: true });
  fs.writeFileSync(cookieFile(), JSON.stringify({ cookies: validCookies(), userId: 42, savedAt: Date.now() }));
  Object.assign(state, { spawned: 0, queueBusy: false, postJobWs: null, order: [], vncPort: undefined, kioskActive: false, browserUserId: 42, browserJar: [] });
  browser.fetchInBrowser.mockReset();
  browser.setBrowserCookies.mockReset().mockResolvedValue(true);
  browser.renewKaSession.mockReset().mockResolvedValue(true);
  killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  stopSession(workspace);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  killSpy.mockRestore();
  fs.rmSync(workspace, { recursive: true, force: true });
});

describe('gateway requests and the bot protection', () => {
  // An expired KA session is an expected state, not a server error: 409 + needs_login pauses the responder.
  it('treats a 401 as an expired session once the renewal brought no fresher token', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 401 }));
    await expect(listConversations(workspace)).rejects.toMatchObject({ name: 'MessagingPausedError', reason: 'needs_login', statusCode: 409, message: expect.stringContaining('Session abgelaufen') });
    expect(fs.existsSync(cookieFile())).toBe(false);
  });

  it('answers an upstream server error as a 502 ApiError carrying the status', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 500, statusText: 'Internal Server Error' }));
    await expect(listConversations(workspace)).rejects.toMatchObject({ statusCode: 502, message: 'Gateway API Fehler: 500 Internal Server Error' });
  });

  it('renews the token on a 401 and repeats the request with it, keeping the session', async () => {
    const renewed = validCookies(7200);  // must outlive the rejected token
    state.browserJar = jarOf(renewed);
    fetchSpy.mockResolvedValue(new Response('', { status: 401 }));
    browser.fetchInBrowser.mockResolvedValue(ok);  // the renewal's browser serves the repeated request
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);
    expect(browser.renewKaSession).toHaveBeenCalledWith(expect.any(Number), { navigate: true });
    const repeated = browser.fetchInBrowser.mock.calls.at(-1)?.[2] as { headers: Record<string, string> };
    expect(repeated.headers.Authorization).toBe(`Bearer ${tokenOf(renewed)}`);
    expect(JSON.parse(fs.readFileSync(cookieFile(), 'utf8')).cookies).toBe(renewed);
  });

  // A 403 from Node may only be the bot protection: the session must survive it.
  it('retries a 403 once through a short-lived browser and keeps the session', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.fetchInBrowser.mockResolvedValue(ok);
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);
    expect(state.spawned).toBe(1);
    // The session file of an older build has no cookie jar: the profile keeps its own cookies.
    expect(browser.setBrowserCookies).not.toHaveBeenCalled();
    expect(fs.existsSync(cookieFile())).toBe(true);
  });

  it('puts the saved cookies back unchanged (domain, path, flags) into the fallback browser', async () => {
    const jar = [{ name: 'auth0', value: 'a', domain: 'login.kleinanzeigen.de', path: '/', secure: true, httpOnly: true }];
    fs.writeFileSync(cookieFile(), JSON.stringify({ cookies: validCookies(), cookieJar: jar, userId: 42, savedAt: Date.now() }));
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.fetchInBrowser.mockResolvedValue(ok);
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);
    expect(browser.setBrowserCookies).toHaveBeenCalledWith(expect.any(Number), jar);
  });

  it('counts the session as expired only when the browser gets a 403 too', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.fetchInBrowser.mockResolvedValue(forbidden);
    await expect(listConversations(workspace)).rejects.toMatchObject({ name: 'MessagingPausedError', reason: 'needs_login', statusCode: 409 });
    expect(fs.existsSync(cookieFile())).toBe(false);
  });

  it('reports a transient block and keeps the cookies while a bot job owns the profile', async () => {
    state.queueBusy = true;
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    await expect(listConversations(workspace)).rejects.toMatchObject({ name: 'GatewayBlockedError', statusCode: 503, reason: 'profile-busy', owner: 'bot' });
    expect(state.spawned).toBe(0);
    expect(fs.existsSync(cookieFile())).toBe(true);
  });

  it('starts at most one fallback browser per 10 minutes', async () => {
    fs.writeFileSync(cookieFile(), JSON.stringify({ cookies: validCookies(), cookieJar: [{ name: 'a', value: 'b', domain: '.kleinanzeigen.de', path: '/' }], userId: 42, savedAt: Date.now() }));
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.setBrowserCookies.mockResolvedValue(false);  // launch is abandoned → browser killed
    await expect(listConversations(workspace)).rejects.toMatchObject({ name: 'GatewayBlockedError' });
    expect(killSpy).toHaveBeenCalledWith(515151, 'SIGTERM');
    await expect(listConversations(workspace)).rejects.toMatchObject({ name: 'GatewayBlockedError' });
    expect(state.spawned).toBe(1);
  });

  it('closes the fallback browser after 2 idle minutes and reuses it until then', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.fetchInBrowser.mockResolvedValue(ok);
    await listConversations(workspace);
    await vi.advanceTimersByTimeAsync(90_000);
    await listConversations(workspace);  // served by the running browser, restarts the idle clock
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(killSpy).not.toHaveBeenCalledWith(515151, 'SIGTERM');
    await vi.advanceTimersByTimeAsync(31_000);
    expect(killSpy).toHaveBeenCalledWith(515151, 'SIGTERM');
    expect(state.spawned).toBe(1);
  });

  it('lets concurrent blocked requests share one fallback browser', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.fetchInBrowser.mockResolvedValue(ok);
    await expect(Promise.all([listConversations(workspace), listConversations(workspace)])).resolves.toEqual([PAGE, PAGE]);
    expect(state.spawned).toBe(1);
  });

  it('uses a running VNC browser first without navigating its tab', async () => {
    state.vncPort = 9555;
    browser.fetchInBrowser.mockResolvedValue(ok);
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);
    expect(browser.fetchInBrowser).toHaveBeenCalledWith(9555, expect.any(String), expect.any(Object), { navigate: false });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('dispatched browser requests with an unknown outcome', () => {
  it('never repeats a POST through Node fetch and reports an unclear send', async () => {
    state.vncPort = 9555;
    browser.fetchInBrowser.mockRejectedValue(new browser.UnknownError());
    await expect(sendMessage(workspace, 'c1', 'Hallo')).rejects.toMatchObject({ name: 'GatewaySendUncertainError', statusCode: 502 });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(state.spawned).toBe(0);
  });

  it('still falls back to Node fetch for a GET', async () => {
    state.vncPort = 9555;
    browser.fetchInBrowser.mockRejectedValue(new browser.UnknownError());
    fetchSpy.mockResolvedValue(new Response(JSON.stringify(PAGE), { status: 200 }));
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('falls back for a POST that was never dispatched (no browser tab)', async () => {
    state.vncPort = 9555;
    browser.fetchInBrowser.mockResolvedValue(null);
    fetchSpy.mockResolvedValue(new Response(null, { status: 204 }));
    await expect(sendMessage(workspace, 'c1', 'Hallo')).resolves.toEqual({ success: true });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  // A 204 must not reach `new Response(body, …)` with a body: that throws in Node.
  it('sends through a running browser that answers 204 No Content', async () => {
    state.vncPort = 9555;
    browser.fetchInBrowser.mockResolvedValue({ status: 204, statusText: '', body: '' });
    await expect(sendMessage(workspace, 'c1', 'Hallo')).resolves.toEqual({ success: true });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('on-demand browser while another owner holds the profile', () => {
  it('does not launch a browser while the VNC kiosk is still starting', async () => {
    state.kioskActive = true;  // kiosk spawned, CDP not ready: getVncKioskPort is still undefined
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    await expect(listConversations(workspace)).rejects.toMatchObject({ name: 'GatewayBlockedError' });
    expect(state.spawned).toBe(0);
    expect(fs.existsSync(cookieFile())).toBe(true);
  });
});

describe('why no browser took a 403', () => {
  const withJar = () => fs.writeFileSync(cookieFile(), JSON.stringify({ cookies: validCookies(), cookieJar: [{ name: 'a', value: 'b', domain: '.kleinanzeigen.de', path: '/' }], userId: 42, savedAt: Date.now() }));
  let warn: ReturnType<typeof vi.spyOn>;
  const notUsedWarnings = () => warn.mock.calls.map((c: unknown[]) => String(c[0])).filter((m: string) => m.startsWith('[messaging] fallback browser not used:'));

  beforeEach(() => {
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(waitForProfileFree).mockReset().mockResolvedValue(true);
  });
  afterEach(() => warn.mockRestore());

  it("queue busy with ANOTHER workspace's job → profile-busy, nothing spawned, no wait", async () => {
    state.queueBusy = true;
    state.postJobWs = '/some/other/workspace';  // the slot holder is a finished job of a foreign workspace
    await expect(listConversations(workspace)).rejects.toMatchObject({ reason: 'profile-busy', owner: 'bot' });
    expect(state.spawned).toBe(0);
    expect(waitForProfileFree).not.toHaveBeenCalled();
  });

  it('kiosk starting (kioskActive, no port) → profile-busy, owner login-window', async () => {
    state.kioskActive = true;
    await expect(listConversations(workspace)).rejects.toMatchObject({ reason: 'profile-busy', owner: 'login-window' });
    expect(state.spawned).toBe(0);
  });

  it('kiosk ready but no www.kleinanzeigen.de tab (fetchInBrowser → null) → profile-busy, owner login-window', async () => {
    state.vncPort = 9555;
    state.kioskActive = true;
    browser.fetchInBrowser.mockResolvedValue(null);
    await expect(listConversations(workspace)).rejects.toMatchObject({ reason: 'profile-busy', owner: 'login-window' });
    expect(state.spawned).toBe(0);
  });

  it("a login window without a KA tab stays login-window while ANOTHER workspace's bot runs", async () => {
    state.vncPort = 9555;
    state.kioskActive = true;
    state.queueBusy = true;
    browser.fetchInBrowser.mockResolvedValue(null);
    await expect(listConversations(workspace)).rejects.toMatchObject({ reason: 'profile-busy', owner: 'login-window' });
  });

  it('post-job phase of this workspace, bot Chromium already gone → launches and serves the request', async () => {
    state.queueBusy = true;
    state.postJobWs = workspace;
    browser.fetchInBrowser.mockResolvedValue(ok);
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);
    expect(state.spawned).toBe(1);
    expect(waitForProfileFree).toHaveBeenCalledWith(workspace, 5000);
  });

  it('post-job phase of a session that stopForBot parked as browserless → still launches and serves', async () => {
    await ensureSession(workspace);
    await stopForBot(workspace);
    state.queueBusy = true;
    state.postJobWs = workspace;
    browser.fetchInBrowser.mockResolvedValue(ok);
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);
    expect(state.spawned).toBe(1);
  });

  it('restartAfterBot hands the on-demand browser a post-job request launched over (no kill mid-request) and it still closes when idle', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await ensureSession(workspace);
    await stopForBot(workspace);
    state.queueBusy = true;
    state.postJobWs = workspace;
    browser.fetchInBrowser.mockResolvedValue(ok);
    await listConversations(workspace);
    expect(killSpy).not.toHaveBeenCalledWith(515151, 'SIGTERM');
    state.queueBusy = false;
    state.postJobWs = null;
    await restartAfterBot(workspace);
    expect(killSpy).not.toHaveBeenCalledWith(515151, 'SIGTERM');
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);  // served by the same browser
    expect(state.spawned).toBe(1);
    await vi.advanceTimersByTimeAsync(121_000);
    expect(killSpy).toHaveBeenCalledWith(515151, 'SIGTERM');  // no orphan: the idle timer ends it
  });

  it('restartAfterBot waits for a post-job launch that is still in flight instead of killing it', async () => {
    await ensureSession(workspace);
    await stopForBot(workspace);
    state.queueBusy = true;
    state.postJobWs = workspace;
    const exited = Promise.withResolvers<boolean>();
    vi.mocked(waitForProfileFree).mockImplementation(() => exited.promise);
    browser.fetchInBrowser.mockResolvedValue(ok);
    const request = listConversations(workspace);
    await vi.waitFor(() => expect(waitForProfileFree).toHaveBeenCalled());
    state.queueBusy = false;  // the queue drained while the launch still waits for the bot's Chromium
    state.postJobWs = null;
    const restarted = restartAfterBot(workspace);
    await Promise.resolve();
    exited.resolve(true);
    await expect(request).resolves.toEqual(PAGE);
    await restarted;
    expect(killSpy).not.toHaveBeenCalledWith(515151, 'SIGTERM');
    expect(state.spawned).toBe(1);
  });

  it('post-job phase, bot Chromium still flushing → waits without killing, then launches', async () => {
    state.queueBusy = true;
    state.postJobWs = workspace;
    const exited = Promise.withResolvers<boolean>();
    vi.mocked(waitForProfileFree).mockImplementation(() => exited.promise);
    browser.fetchInBrowser.mockResolvedValue(ok);
    const result = listConversations(workspace);
    await vi.waitFor(() => expect(waitForProfileFree).toHaveBeenCalled());
    expect(state.order).toEqual([]);  // nothing launched while the bot's browser is still there
    expect(state.spawned).toBe(0);
    exited.resolve(true);
    await expect(result).resolves.toEqual(PAGE);
    expect(vi.mocked(waitForProfileFree).mock.calls[0]).toEqual([workspace, 5000]);  // no { kill: true }
    expect(state.order).toEqual(['ensure']);
    expect(state.spawned).toBe(1);
  });

  it('post-job phase: concurrent requests during the wait share one launch and are both served', async () => {
    state.queueBusy = true;
    state.postJobWs = workspace;
    const exited = Promise.withResolvers<boolean>();
    vi.mocked(waitForProfileFree).mockImplementation(() => exited.promise);
    browser.fetchInBrowser.mockResolvedValue(ok);
    const both = Promise.all([listConversations(workspace), listConversations(workspace)]);
    await vi.waitFor(() => expect(waitForProfileFree).toHaveBeenCalled());
    await Promise.resolve();
    exited.resolve(true);
    await expect(both).resolves.toEqual([PAGE, PAGE]);
    expect(state.spawned).toBe(1);
    expect(waitForProfileFree).toHaveBeenCalledTimes(1);
  });

  it('a token renewal arriving while a post-job fallback waits joins that launch (one browser)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    state.queueBusy = true;
    state.postJobWs = workspace;
    const exited = Promise.withResolvers<boolean>();
    vi.mocked(waitForProfileFree).mockImplementation(() => exited.promise);
    browser.fetchInBrowser.mockResolvedValue(ok);
    const result = listConversations(workspace);  // token still fresh: the 403 fallback waits first
    await vi.waitFor(() => expect(waitForProfileFree).toHaveBeenCalled());
    vi.setSystemTime(Date.now() + 3400_000);  // the token is about to run out: the renewal is due now
    const session = await ensureSession(workspace);  // starts the renewal while the wait is pending
    expect(session.launching).toBeDefined();
    exited.resolve(true);
    await expect(result).resolves.toEqual(PAGE);
    await session.renewing;
    expect(browser.renewKaSession).toHaveBeenCalled();  // the renewal ran, in the shared browser
    expect(waitForProfileFree).toHaveBeenCalledTimes(1);
    expect(state.spawned).toBe(1);
  });

  it('post-job phase, profile not free within 5 s → profile-busy, nothing spawned', async () => {
    state.queueBusy = true;
    state.postJobWs = workspace;
    vi.mocked(waitForProfileFree).mockResolvedValue(false);
    await expect(listConversations(workspace)).rejects.toMatchObject({ reason: 'profile-busy', owner: 'bot' });
    expect(state.spawned).toBe(0);
    expect(state.order).toEqual([]);
  });

  it('post-job phase: the slot moving to a new job of the same workspace during the wait → profile-busy, nothing launched', async () => {
    await ensureSession(workspace);
    await stopForBot(workspace);
    state.queueBusy = true;
    state.postJobWs = workspace;
    const exited = Promise.withResolvers<boolean>();
    vi.mocked(waitForProfileFree).mockImplementation(() => exited.promise);
    browser.fetchInBrowser.mockResolvedValue(ok);
    const result = listConversations(workspace);
    const outcome = expect(result).rejects.toMatchObject({ reason: 'profile-busy', owner: 'bot' });
    await vi.waitFor(() => expect(waitForProfileFree).toHaveBeenCalled());
    state.postJobWs = null;  // the next job of this workspace now holds the slot (running)
    exited.resolve(true);
    await outcome;
    expect(state.spawned).toBe(0);
    expect(state.order).toEqual([]);  // ensureProfileFreeForLaunch never ran
  });

  it('post-job phase bypasses the fallback throttle: a fallback 3 minutes before the job does not make it refused', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    browser.fetchInBrowser.mockResolvedValue(ok);
    await listConversations(workspace);  // fallback launch before the job
    expect(state.spawned).toBe(1);
    await stopForBot(workspace);  // the job starts: kills that browser, parks the session
    vi.setSystemTime(Date.now() + 3 * 60_000);
    state.queueBusy = true;
    state.postJobWs = workspace;
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);
    expect(state.spawned).toBe(2);
  });

  // The job took the profile (stopForBot) and the post-job browser is gone again: the Node 403 after it was never a refusal.
  it('a fallback before a short job does not throttle the first 403 after the job: it launches again, not refused', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    browser.fetchInBrowser.mockResolvedValue(ok);
    await listConversations(workspace);  // fallback at T0 (throttle starts)
    expect(state.spawned).toBe(1);
    await stopForBot(workspace);  // the job starts
    state.queueBusy = true;
    state.postJobWs = workspace;
    await vi.advanceTimersByTimeAsync(60_000);
    await listConversations(workspace);  // post-job launch serves it
    expect(state.spawned).toBe(2);
    state.queueBusy = false;  // the queue drains
    state.postJobWs = null;
    await restartAfterBot(workspace);
    await vi.advanceTimersByTimeAsync(121_000);  // the post-job browser closed after idle
    expect(killSpy).toHaveBeenCalledWith(515151, 'SIGTERM');
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);  // next Node 403 → launches (no 10-min throttle from T0)
    expect(state.spawned).toBe(3);
  });

  it('the post-job launch itself leaves the throttle unset', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    await ensureSession(workspace);
    await stopForBot(workspace);  // the job starts: no throttle entry exists from here on
    state.queueBusy = true;
    state.postJobWs = workspace;
    browser.fetchInBrowser.mockResolvedValue(ok);
    await listConversations(workspace);  // post-job launch (must not set the throttle)
    state.queueBusy = false;
    state.postJobWs = null;
    await restartAfterBot(workspace);
    await vi.advanceTimersByTimeAsync(121_000);  // the browser closes after idle; no second stopForBot clears anything
    expect(killSpy).toHaveBeenCalledWith(515151, 'SIGTERM');
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);  // throttled (refused) if the launch had set it
    expect(state.spawned).toBe(2);
  });

  it('token renewal while the kiosk is starting launches nothing', async () => {
    saveSession(validCookies(300));
    await ensureSession(workspace);
    state.kioskActive = true;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 10 * 60_000);  // the token has run out: ensureSession awaits the renewal
    await ensureSession(workspace);
    expect(state.spawned).toBe(0);
    expect(browser.renewKaSession).not.toHaveBeenCalled();
  });

  it('token renewal while the kiosk is ready without a www tab launches nothing', async () => {
    saveSession(validCookies(300));
    await ensureSession(workspace);
    state.vncPort = 9555;
    state.kioskActive = true;
    browser.renewKaSession.mockResolvedValue(false);  // the kiosk has no usable tab
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await ensureSession(workspace);
    expect(state.spawned).toBe(0);
  });

  it('after the idle reaper closed the login window, a blocked request is served again', async () => {
    state.kioskActive = true;
    await expect(listConversations(workspace)).rejects.toMatchObject({ reason: 'profile-busy', owner: 'login-window' });
    state.kioskActive = false;  // the reaper tore the kiosk down
    browser.fetchInBrowser.mockResolvedValue(ok);
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);
    expect(state.spawned).toBe(1);
  });

  it('post-job phase: the login window opening during the wait → profile-busy, ensureProfileFreeForLaunch never runs', async () => {
    await ensureSession(workspace);
    await stopForBot(workspace);
    state.queueBusy = true;
    state.postJobWs = workspace;
    const exited = Promise.withResolvers<boolean>();
    vi.mocked(waitForProfileFree).mockImplementation(() => exited.promise);
    browser.fetchInBrowser.mockResolvedValue(ok);
    const outcome = expect(listConversations(workspace)).rejects.toMatchObject({ reason: 'profile-busy' });
    await vi.waitFor(() => expect(waitForProfileFree).toHaveBeenCalled());
    state.kioskActive = true;  // the user opened the login window meanwhile
    exited.resolve(true);
    await outcome;
    expect(state.spawned).toBe(0);
    expect(state.order).toEqual([]);
  });

  it('a refusal without an active throttle carries no retryAt (it must never lie in the past)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    browser.fetchInBrowser.mockResolvedValueOnce(ok);
    await listConversations(workspace);  // launches the on-demand browser, starts the throttle
    vi.setSystemTime(Date.now() + 11 * 60_000);
    browser.fetchInBrowser.mockResolvedValue(null);  // the live own browser has no KA tab
    const err: unknown = await listConversations(workspace).catch((e: unknown) => e);
    expect(err).toMatchObject({ name: 'GatewayBlockedError', reason: 'refused' });
    expect((err as GatewayBlockedError).retryAt).toBeUndefined();  // shape asserted above
  });

  it('fallback throttled → refused, retry at the end of the 10-minute throttle', async () => {
    withJar();
    browser.setBrowserCookies.mockResolvedValue(false);
    const before = Date.now();
    await expect(listConversations(workspace)).rejects.toMatchObject({ reason: 'refused' });
    const err: unknown = await listConversations(workspace).catch((e: unknown) => e);
    expect(err).toMatchObject({ name: 'GatewayBlockedError', reason: 'refused', retryAt: expect.any(Number) });
    const { retryAt } = err as GatewayBlockedError;  // shape asserted above
    expect(retryAt).toBeGreaterThanOrEqual(before + 10 * 60_000);
    expect(retryAt).toBeLessThanOrEqual(Date.now() + 10 * 60_000);
    expect(state.spawned).toBe(1);
  });

  it('launch failed (setBrowserCookies false) → refused', async () => {
    withJar();
    browser.setBrowserCookies.mockResolvedValue(false);
    await expect(listConversations(workspace)).rejects.toMatchObject({ name: 'GatewayBlockedError', reason: 'refused', owner: undefined });
  });

  it('logs one "fallback browser not used" warning per distinct reason in a row', async () => {
    state.queueBusy = true;
    await expect(listConversations(workspace)).rejects.toMatchObject({ reason: 'profile-busy' });
    await expect(listConversations(workspace)).rejects.toMatchObject({ reason: 'profile-busy' });
    expect(notUsedWarnings()).toHaveLength(1);
    expect(notUsedWarnings()[0]).toContain('profile busy');
    state.queueBusy = false;
    withJar();
    browser.setBrowserCookies.mockResolvedValue(false);
    await expect(listConversations(workspace)).rejects.toMatchObject({ reason: 'refused' });
    expect(notUsedWarnings()).toHaveLength(2);
    expect(notUsedWarnings()[1]).toContain('refused');
  });
});

describe('keeping the access token fresh', () => {
  it('takes over a fresher saved session (written by a bot job) without starting a browser', async () => {
    saveSession(validCookies(300));  // expires in 5 min: renewal is due
    await ensureSession(workspace);
    const fromBotJob = validCookies(3600);
    saveSession(fromBotJob);
    await (await ensureSession(workspace)).renewing;  // the renewal runs in the background
    fetchSpy.mockResolvedValue(new Response(JSON.stringify(PAGE), { status: 200 }));
    await listConversations(workspace);
    expect((fetchSpy.mock.calls.at(-1)?.[1] as { headers: Record<string, string> }).headers.Authorization).toBe(`Bearer ${tokenOf(fromBotJob)}`);
    expect(state.spawned).toBe(0);
  });

  it('renews through a short-lived browser shortly before the token runs out', async () => {
    saveSession(validCookies(300));
    const renewed = validCookies(3600);
    state.browserJar = jarOf(renewed);
    await ensureSession(workspace);
    await (await ensureSession(workspace)).renewing;
    expect(JSON.parse(fs.readFileSync(cookieFile(), 'utf8')).cookies).toBe(renewed);
    expect(state.spawned).toBe(1);
  });

  it('keeps the old token when the browser is logged into another account', async () => {
    saveSession(validCookies(300));
    state.browserJar = jarOf(validCookies(3600));
    state.browserUserId = 99;
    await ensureSession(workspace);
    const before = fs.readFileSync(cookieFile(), 'utf8');
    expect(await (await ensureSession(workspace)).renewing).toBe(false);
    expect(fs.readFileSync(cookieFile(), 'utf8')).toBe(before);
  });

  it('saves nothing when the session is stopped while the renewal runs', async () => {
    saveSession(validCookies(300));
    state.browserJar = jarOf(validCookies(3600));
    const reload = Promise.withResolvers<boolean>();
    browser.renewKaSession.mockReturnValue(reload.promise);
    await ensureSession(workspace);
    const renewing = (await ensureSession(workspace)).renewing;
    await vi.waitFor(() => expect(browser.renewKaSession).toHaveBeenCalled());
    stopSession(workspace);
    fs.rmSync(cookieFile());
    reload.resolve(true);
    expect(await renewing).toBe(false);
    expect(fs.existsSync(cookieFile())).toBe(false);
  });

  it('leaves a token alone that is valid for longer than 10 minutes', async () => {
    await ensureSession(workspace);
    await ensureSession(workspace);
    expect(browser.renewKaSession).not.toHaveBeenCalled();
    expect(state.spawned).toBe(0);
  });

  it('never starts a browser for the renewal while a bot job owns the profile', async () => {
    saveSession(validCookies(300));
    await ensureSession(workspace);
    state.queueBusy = true;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 10 * 60_000);  // the token has run out: ensureSession awaits the renewal
    await ensureSession(workspace);
    expect(state.spawned).toBe(0);
  });

  it('takes over a fresher saved login even right after a failed browser renewal', async () => {
    saveSession(validCookies(300));
    await ensureSession(workspace);
    expect(await (await ensureSession(workspace)).renewing).toBe(false);  // the browser had nothing fresher
    const fromBotJob = validCookies(3600);
    saveSession(fromBotJob);
    await ensureSession(workspace);  // inside the 5-minute retry wait
    fetchSpy.mockResolvedValue(new Response(JSON.stringify(PAGE), { status: 200 }));
    await listConversations(workspace);
    expect((fetchSpy.mock.calls.at(-1)?.[1] as { headers: Record<string, string> }).headers.Authorization).toBe(`Bearer ${tokenOf(fromBotJob)}`);
  });

  // Two requests in flight: the first one's renewal must not make the slower one's 401 end the new session.
  it('repeats a 401 with a token another request renewed meanwhile instead of dropping the session', async () => {
    saveSession(validCookies(300));
    await ensureSession(workspace);
    const renewed = validCookies(3600);
    fetchSpy.mockImplementationOnce(async () => {
      saveSession(renewed);
      await ensureSession(workspace);  // another caller takes the fresher login over
      return new Response('', { status: 401 });
    }).mockResolvedValue(new Response(JSON.stringify(PAGE), { status: 200 }));
    await expect(listConversations(workspace)).resolves.toEqual(PAGE);
    expect((fetchSpy.mock.calls.at(-1)?.[1] as { headers: Record<string, string> }).headers.Authorization).toBe(`Bearer ${tokenOf(renewed)}`);
    expect(fs.existsSync(cookieFile())).toBe(true);
  });
});

describe('kaSessionFetch (ad list and actions with the session)', () => {
  const LIST = 'https://www.kleinanzeigen.de/m-meine-anzeigen-verwalten.json?pageNum=1';

  it('repeats a Node 403 through a short-lived browser and keeps its content type', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.fetchInBrowser.mockResolvedValue({ status: 200, statusText: 'OK', contentType: 'application/json', body: '{"ads":[]}' });
    const res = await kaSessionFetch(workspace, LIST, { timeoutMs: 15_000 });
    expect(res?.status).toBe(200);
    expect(res?.headers.get('content-type')).toBe('application/json');
    // Cookies only: the gateway's Bearer token is not sent to other endpoints.
    const init = fetchSpy.mock.calls[0][1] as { headers: Record<string, string>; signal?: AbortSignal };
    expect(init.headers.Authorization).toBeUndefined();
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('hands a 401 back without deleting the saved session when no renewal helps', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 401 }));
    expect((await kaSessionFetch(workspace, LIST, {}))?.status).toBe(401);
    expect(fs.existsSync(cookieFile())).toBe(true);
  });

  it('always sends the session cookies, never a Cookie or User-Agent the caller passed', async () => {
    fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));
    await kaSessionFetch(workspace, LIST, { headers: { Cookie: 'stale=1', 'User-Agent': 'old' } });
    const headers = (fetchSpy.mock.calls[0][1] as { headers: Record<string, string> }).headers;
    expect(headers.Cookie).toBe(JSON.parse(fs.readFileSync(cookieFile(), 'utf8')).cookies);
    expect(headers['User-Agent']).not.toBe('old');
  });

  it('returns null without a usable session', async () => {
    fs.rmSync(cookieFile());
    expect(await kaSessionFetch(workspace, LIST, {})).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('a served request ends a refusal backoff and an in-job browser can answer', () => {
  const LIST = 'https://www.kleinanzeigen.de/m-meine-anzeigen-verwalten.json?pageNum=1';
  beforeEach(() => { vi.mocked(clearKaRefusal).mockClear(); vi.mocked(clearKaActionCooldown).mockClear(); });

  it('a gateway (messages) success does NOT end a www refusal: other host', async () => {
    fetchSpy.mockResolvedValue(new Response(JSON.stringify(PAGE), { status: 200 }));
    await listConversations(workspace);
    expect(clearKaRefusal).not.toHaveBeenCalled();
    expect(clearKaActionCooldown).not.toHaveBeenCalled();
  });

  it('a www success (kaSessionFetch 2xx: ad list, actions) ends the sync backoff and the actions cooldown; a refusal does not', async () => {
    fetchSpy.mockResolvedValue(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
    await kaSessionFetch(workspace, LIST, {});
    expect(clearKaRefusal).toHaveBeenCalledWith(workspace);
    expect(clearKaActionCooldown).toHaveBeenCalledWith(workspace);
    vi.mocked(clearKaRefusal).mockClear();
    vi.mocked(clearKaActionCooldown).mockClear();
    state.queueBusy = true;
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    await expect(kaSessionFetch(workspace, LIST, {})).rejects.toMatchObject({ name: 'GatewayBlockedError' });
    expect(clearKaRefusal).not.toHaveBeenCalled();
    expect(clearKaActionCooldown).not.toHaveBeenCalled();
  });

  it('kaSessionFetch with browserPort answers from that browser: no Node fetch, no fallback launch', async () => {
    state.queueBusy = true;
    browser.fetchInBrowser.mockResolvedValue({ status: 200, statusText: 'OK', body: '{"ads":[]}', contentType: 'application/json' });
    const res = await kaSessionFetch(workspace, LIST, { browserPort: 9333 });
    expect(res?.status).toBe(200);
    expect(await res?.json()).toEqual({ ads: [] });
    expect(browser.fetchInBrowser).toHaveBeenCalledWith(9333, LIST, expect.objectContaining({ method: undefined }), { navigate: false });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(state.spawned).toBe(0);
    expect(clearKaRefusal).toHaveBeenCalledWith(workspace);
  });

  it('browserPort without a Kleinanzeigen tab (null) takes the normal path', async () => {
    browser.fetchInBrowser.mockResolvedValue(null);
    fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));
    expect((await kaSessionFetch(workspace, LIST, { browserPort: 9333 }))?.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('browserPort is for GET only: a POST never goes through it', async () => {
    fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));
    await kaSessionFetch(workspace, LIST, { browserPort: 9333, method: 'POST', body: '{}' });
    expect(browser.fetchInBrowser).not.toHaveBeenCalledWith(9333, expect.anything(), expect.anything(), expect.anything());
  });

  it('a 200 text/html answer (login or block page) is no www success: nothing is cleared (Node path)', async () => {
    fetchSpy.mockResolvedValue(new Response('<html>blocked</html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }));
    const res = await kaSessionFetch(workspace, LIST, {});
    expect(res?.status).toBe(200);
    expect(clearKaRefusal).not.toHaveBeenCalled();
    expect(clearKaActionCooldown).not.toHaveBeenCalled();
  });

  it('a 200 text/html answer through browserPort clears nothing either', async () => {
    browser.fetchInBrowser.mockResolvedValue({ status: 200, statusText: 'OK', body: '<html></html>', contentType: 'text/html' });
    await kaSessionFetch(workspace, LIST, { browserPort: 9333 });
    expect(clearKaRefusal).not.toHaveBeenCalled();
    expect(clearKaActionCooldown).not.toHaveBeenCalled();
  });

  it('status sync / actions in the post-job phase: the post-job launch serves a Node 403 and the refusal ends', async () => {
    await ensureSession(workspace);
    await stopForBot(workspace);
    state.queueBusy = true;
    state.postJobWs = workspace;
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.fetchInBrowser.mockResolvedValue({ status: 200, statusText: 'OK', contentType: 'application/json', body: '{"ads":[]}' });
    const res = await kaSessionFetch(workspace, LIST, {});
    expect(res?.status).toBe(200);
    expect(state.spawned).toBe(1);
    expect(clearKaRefusal).toHaveBeenCalledWith(workspace);
    expect(clearKaActionCooldown).toHaveBeenCalledWith(workspace);
  });

  it('a 403 that a fallback browser gets too is handed back as a 403 (a refusal), never as an expired session', async () => {
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.fetchInBrowser.mockResolvedValue(forbidden);
    const res = await kaSessionFetch(workspace, LIST, {});
    expect(res?.status).toBe(403);
    expect(fs.existsSync(cookieFile())).toBe(true);
    expect(clearKaRefusal).not.toHaveBeenCalled();
  });
});

describe('accessTokenExpiry', () => {
  it('reads the exp claim in ms, 0 without a token and null for an unreadable one', () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    expect(accessTokenExpiry(`access_token=${b64({})}.${b64({ exp })}.s`)).toBe(exp * 1000);
    expect(accessTokenExpiry('JSESSIONID=abc')).toBe(0);
    expect(accessTokenExpiry('access_token=garbage')).toBeNull();
    expect(accessTokenExpiry(`access_token=${b64({})}.${b64({})}.s`)).toBeNull();
  });
});
