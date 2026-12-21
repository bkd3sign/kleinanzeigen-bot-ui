// Contention matrix for the push unread watch: the real gateway with Node fetch, browsers, queue and kiosk mocked
// (same harness as gateway-fetch-fallback.test.ts). Kleinanzeigen is never contacted.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { state, spawnStub, browser, notify, touchVncWindow } = vi.hoisted(() => {
  const { EventEmitter } = require('events') as typeof import('events');
  const s = { spawned: 0, queueBusy: false, postJobWs: null as string | null, vncPort: undefined as number | undefined, kioskActive: false, browserUserId: 42 as number | null, respUntil: 0 };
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
    notify: vi.fn(),
    touchVncWindow: vi.fn(),
  };
});

vi.mock('child_process', () => {
  const mod = { spawn: spawnStub, execFile: vi.fn(), execFileSync: vi.fn(), execSync: vi.fn() };
  return { ...mod, default: mod };
});
vi.mock('@/lib/bot/browser-cleanup', () => ({
  ensureProfileFreeForLaunch: vi.fn(async () => true),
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
  extractCookieObjectsFromCDP: async () => [],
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
vi.mock('@/lib/bot/jobs', () => ({ jobs: new Map() }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncKioskPort: () => state.vncPort, isVncKioskActive: () => state.kioskActive, touchVncWindow }));
vi.mock('../responder', () => ({ startResponder: vi.fn(), resumeResponderNow: vi.fn(), countPendingReviews: () => 0, rateLimitedUntil: () => state.respUntil }));
vi.mock('@/lib/stats/sync-flight', () => ({ clearKaRefusal: vi.fn() }));
vi.mock('@/lib/push/send', () => ({ notify }));

import { ensureSession, listConversations, stopSession } from '../gateway';
import { watchOnce } from '@/lib/push/messaging-watch';
import { upsertSubscription } from '@/lib/push/store';
import { rec } from '@/lib/push/__tests__/helpers';
import { isKaActionBlocked, startKaActionCooldown, clearKaActionCooldown } from '@/lib/ka/action-cooldown';
import { SESSION_FILE } from '@/lib/ka/management-api';

const page = (unread: number) => ({ conversations: [], numUnreadMessages: unread });
const okAnswer = (unread: number) => ({ status: 200, statusText: 'OK', body: JSON.stringify(page(unread)) });
const forbidden = { status: 403, statusText: 'Forbidden', body: '' };
const json = (unread: number) => new Response(JSON.stringify(page(unread)), { status: 200 });

function validCookies(seconds = 3600): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `access_token=${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + seconds })}.sig; JSESSIONID=abc`;
}

let workspace: string;
let fetchSpy: ReturnType<typeof vi.fn>;
let killSpy: ReturnType<typeof vi.spyOn>;
const cookieFile = () => path.join(workspace, SESSION_FILE);
const pushTypes = () => notify.mock.calls.map((c) => c[1].type as string);

function saveSession(withJar = false): void {
  fs.mkdirSync(path.dirname(cookieFile()), { recursive: true });
  const jar = withJar ? { cookieJar: [{ name: 'a', value: 'b', domain: '.kleinanzeigen.de', path: '/' }] } : {};
  fs.writeFileSync(cookieFile(), JSON.stringify({ cookies: validCookies(), ...jar, userId: 42, savedAt: Date.now() }));
}

/** Session in place, one idle tick that seeds the unread baseline (0). Everything after is the contention under test. */
async function seeded(withJar = false): Promise<void> {
  saveSession(withJar);
  await upsertSubscription(workspace, rec('https://fcm.googleapis.com/a'));
  fetchSpy.mockImplementation(async () => json(0));
  await ensureSession(workspace);
  await watchOnce(workspace);
  expect(pushTypes()).toEqual([]);
  fetchSpy.mockClear();
}

/** The contention is over and two messages came in: the very next tick delivers them. */
async function recoversWithPush(): Promise<void> {
  fetchSpy.mockImplementation(async () => json(2));
  browser.fetchInBrowser.mockResolvedValue(okAnswer(2));
  await watchOnce(workspace);
  expect(pushTypes()).toEqual(['new_message']);
}

beforeEach(async () => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'watch-contention-'));
  process.env.BOT_DIR = workspace;
  Object.assign(state, { spawned: 0, queueBusy: false, postJobWs: null, vncPort: undefined, kioskActive: false, browserUserId: 42, respUntil: 0 });
  browser.fetchInBrowser.mockReset();
  browser.setBrowserCookies.mockReset().mockResolvedValue(true);
  browser.renewKaSession.mockReset().mockResolvedValue(true);
  notify.mockReset();
  touchVncWindow.mockReset();
  clearKaActionCooldown(workspace);
  delete (globalThis as { __pushWatch?: unknown }).__pushWatch;
  killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true);
  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  stopSession(workspace);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  killSpy.mockRestore();
  clearKaActionCooldown(workspace);
  fs.rmSync(workspace, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

describe('watch contention matrix', () => {
  it('idle, Node answers 200: plain success', async () => {
    await seeded();
    fetchSpy.mockImplementation(async () => json(3));
    await watchOnce(workspace);
    expect(pushTypes()).toEqual(['new_message']);
    expect(notify.mock.calls[0][1].body).toBe('3 neue Nachrichten – unter „Nachrichten“ lesen und antworten');
    expect(state.spawned).toBe(0);
  });

  it('Node 403, the fallback browser serves it: success, session kept', async () => {
    await seeded();
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.fetchInBrowser.mockResolvedValue(okAnswer(2));
    await watchOnce(workspace);
    expect(pushTypes()).toEqual(['new_message']);
    expect(state.spawned).toBe(1); // the gateway's own throttled fallback, not an extra launch of the watch
    expect(fs.existsSync(cookieFile())).toBe(true);
  });

  it('bot job running: no request, no browser, no push; the next tick after the job delivers', async () => {
    await seeded();
    state.queueBusy = true;
    await watchOnce(workspace);
    await watchOnce(workspace);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(state.spawned).toBe(0);
    expect(pushTypes()).toEqual([]);
    state.queueBusy = false;
    await recoversWithPush();
  });

  it('post-job sync (queue slot still held by this workspace): skipped like a running job, then delivered once the slot is released', async () => {
    await seeded();
    state.queueBusy = true;
    state.postJobWs = workspace;
    await watchOnce(workspace);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(state.spawned).toBe(0);
    expect(pushTypes()).toEqual([]);
    state.queueBusy = false;
    state.postJobWs = null;
    await recoversWithPush();
  });

  it('VNC kiosk starting (no CDP port yet): "waiting for the browser" is a skip, never messaging_lost, nothing launched, then delivered', async () => {
    await seeded();
    state.kioskActive = true;
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    await watchOnce(workspace);
    await watchOnce(workspace);
    expect(state.spawned).toBe(0);
    expect(pushTypes()).toEqual([]);
    expect(isKaActionBlocked(workspace)).toBe(false);
    expect(fs.existsSync(cookieFile())).toBe(true);
    state.kioskActive = false;
    await recoversWithPush();
  });

  it('VNC kiosk ready but without a www.kleinanzeigen.de tab: skip, no push, no launch, no new backoff', async () => {
    await seeded();
    state.vncPort = 9555;
    state.kioskActive = true;
    browser.fetchInBrowser.mockResolvedValue(null);
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    await watchOnce(workspace);
    expect(state.spawned).toBe(0);
    expect(pushTypes()).toEqual([]);
    expect(isKaActionBlocked(workspace)).toBe(false);
    state.vncPort = undefined;
    state.kioskActive = false;
    await recoversWithPush();
  });

  it('VNC kiosk left running with nobody polling: the watch never counts as a client (no heartbeat), and succeeds once the kiosk was reaped', async () => {
    await seeded();
    state.vncPort = 9555;
    state.kioskActive = true;
    browser.fetchInBrowser.mockResolvedValue(null);
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    await watchOnce(workspace);
    await watchOnce(workspace);
    expect(touchVncWindow).not.toHaveBeenCalled();
    state.vncPort = undefined; // reaped server-side
    state.kioskActive = false;
    await recoversWithPush();
    expect(touchVncWindow).not.toHaveBeenCalled();
  });

  it('fallback launch throttled or failed: a refusal for this tick only, no messaging_lost, at most one launch per 10 minutes', async () => {
    await seeded(true);
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.setBrowserCookies.mockResolvedValue(false); // the launch is abandoned
    await watchOnce(workspace);
    await watchOnce(workspace); // throttled now
    expect(state.spawned).toBe(1);
    expect(pushTypes()).toEqual([]);
    expect(isKaActionBlocked(workspace)).toBe(false); // the watch starts no backoff of its own
    expect(fs.existsSync(cookieFile())).toBe(true);
  });

  it('refused through a browser (403): the session counts as ended → exactly one messaging_lost, no repeat on later ticks', async () => {
    await seeded();
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.fetchInBrowser.mockResolvedValue(forbidden);
    await watchOnce(workspace);
    expect(pushTypes()).toEqual(['messaging_lost']);
    expect(fs.existsSync(cookieFile())).toBe(false);
    await watchOnce(workspace);
    await watchOnce(workspace);
    expect(pushTypes()).toEqual(['messaging_lost']);
  });

  it('429 without Retry-After: skipped, no push, no backoff by the watch, the next tick succeeds (error clears)', async () => {
    await seeded();
    fetchSpy.mockResolvedValue(new Response('', { status: 429 }));
    await watchOnce(workspace);
    expect(pushTypes()).toEqual([]);
    expect(isKaActionBlocked(workspace)).toBe(false);
    await recoversWithPush();
  });

  it('429 with Retry-After: no request inside the window (the header is honoured, no cooldown started), the next success after it clears the wait', async () => {
    await seeded();
    vi.useFakeTimers({ toFake: ['Date'] });
    fetchSpy.mockResolvedValue(new Response('', { status: 429, headers: { 'Retry-After': '120' } }));
    await watchOnce(workspace);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(pushTypes()).toEqual([]);
    expect(isKaActionBlocked(workspace)).toBe(false);
    vi.advanceTimersByTime(60_000);
    await watchOnce(workspace);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(61_000);
    await recoversWithPush();
    fetchSpy.mockImplementation(async () => json(3)); // cleared: the next tick asks at once
    await watchOnce(workspace);
    expect(pushTypes()).toEqual(['new_message', 'new_message']);
    vi.useRealTimers();
  });

  it('responder rate-limit backoff running: no request until it ended, then delivered', async () => {
    await seeded();
    state.respUntil = Date.now() + 60_000;
    await watchOnce(workspace);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(pushTypes()).toEqual([]);
    state.respUntil = 0;
    await recoversWithPush();
  });

  it('session found expired by another caller first (the responder poll): exactly one messaging_lost; a user stop sends none', async () => {
    await seeded();
    fetchSpy.mockResolvedValue(new Response('', { status: 401 }));
    await expect(listConversations(workspace)).rejects.toMatchObject({ name: 'MessagingPausedError', reason: 'needs_login' });
    await watchOnce(workspace);
    await watchOnce(workspace);
    expect(pushTypes()).toEqual(['messaging_lost']);

    saveSession(); // login again, then the user stops the session on purpose
    fetchSpy.mockImplementation(async () => json(0));
    await ensureSession(workspace);
    await watchOnce(workspace);
    stopSession(workspace);
    await watchOnce(workspace);
    expect(pushTypes()).toEqual(['messaging_lost']);
  });

  it('expiry, a new login and a user stop before the next tick: no false messaging_lost (stopSession clears the record)', async () => {
    await seeded();
    fetchSpy.mockResolvedValue(new Response('', { status: 401 }));
    await expect(listConversations(workspace)).rejects.toMatchObject({ reason: 'needs_login' });
    saveSession(); // logged in again, no watch tick in between
    fetchSpy.mockImplementation(async () => json(0));
    await ensureSession(workspace);
    stopSession(workspace); // the user stops messaging before the tick looks
    await watchOnce(workspace);
    await watchOnce(workspace);
    expect(pushTypes()).toEqual([]);
  });

  it('refusal cooldown running (action-cooldown): no request until it ends', async () => {
    await seeded();
    startKaActionCooldown(workspace, null);
    await watchOnce(workspace);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(pushTypes()).toEqual([]);
    clearKaActionCooldown(workspace);
    await recoversWithPush();
  });

  it('error clears: after a loss and a new login the next success resets the loss, and a second loss pushes again', async () => {
    await seeded();
    fetchSpy.mockResolvedValue(new Response('', { status: 403 }));
    browser.fetchInBrowser.mockResolvedValue(forbidden);
    await watchOnce(workspace);
    expect(pushTypes()).toEqual(['messaging_lost']);

    saveSession(); // the user logged in again
    browser.fetchInBrowser.mockReset();
    fetchSpy.mockImplementation(async () => json(0));
    await ensureSession(workspace);
    await watchOnce(workspace);
    expect(pushTypes()).toEqual(['messaging_lost']);

    // The 10-minute fallback throttle of the first refusal still runs: the second loss is a rejected token.
    fetchSpy.mockResolvedValue(new Response('', { status: 401 }));
    await watchOnce(workspace);
    expect(pushTypes()).toEqual(['messaging_lost', 'messaging_lost']);
  });
});
