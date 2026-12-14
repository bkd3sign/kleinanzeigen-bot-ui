import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { spawnMock, h } = vi.hoisted(() => {
  const { EventEmitter } = require('events') as typeof import('events');
  return {
    spawnMock: vi.fn(() => Object.assign(new EventEmitter(), { pid: 0, kill: () => true, stdout: new EventEmitter(), stderr: new EventEmitter() })),
    h: {
      queueBusy: false,
      kioskPort: undefined as number | undefined,
      kioskActive: false,
      cookies: '',
      browserUserId: null as number | null,
      cdpDown: false,
    },
  };
});

vi.mock('child_process', () => {
  const mod = { spawn: spawnMock, execFile: vi.fn(), execFileSync: vi.fn(), execSync: vi.fn() };
  return { ...mod, default: mod };
});
vi.mock('@/lib/bot/browser-cleanup', () => ({
  ensureProfileFreeForLaunch: vi.fn(async () => {}),
  detectBrowserBin: () => '/usr/bin/chromium',
  killOrphanedChromium: vi.fn(),
  cleanBrowserProfile: vi.fn(),
}));
vi.mock('@/lib/browser/cdp', async (orig) => ({
  ...(await orig<typeof import('@/lib/browser/cdp')>()),
  extractCookieObjectsFromCDP: async () => h.cookies.split('; ').filter(Boolean).map((pair) => {
    const eq = pair.indexOf('=');
    return { name: pair.slice(0, eq), value: pair.slice(eq + 1), domain: '.kleinanzeigen.de', path: '/', secure: true };
  }),
  waitForCdp: async () => { if (h.cdpDown) throw new Error('CDP not reachable'); },
  openPageSocket: async () => ({ close: () => {} }),
  createCdpClient: () => ({ send: async () => ({}), evaluate: async () => undefined }),
}));
vi.mock('@/lib/browser/stealth', async (orig) => ({ ...(await orig<typeof import('@/lib/browser/stealth')>()), injectStealthScript: async () => {} }));
vi.mock('@/lib/bot/queue', () => ({ isQueueBusy: () => h.queueBusy, POST_JOB_SYNC_WAIT_MS: 50 }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncKioskPort: () => h.kioskPort, isVncKioskActive: () => h.kioskActive }));
vi.mock('../browser-fetch', () => ({
  fetchInBrowser: vi.fn(),
  fetchUserIdInBrowser: async () => h.browserUserId,
  setBrowserCookies: vi.fn(),
  renewKaSession: vi.fn(async () => false),
  BrowserFetchOutcomeUnknownError: class extends Error {},
}));
vi.mock('../responder', () => ({ startResponder: vi.fn(), resumeResponderNow: vi.fn() }));

import { ensureSession, stopForBot, adoptVncSession, getMessagingStatus, stopSession, restartAfterBot } from '../gateway';
import { getLoginLoop, setLoginLoop } from '@/lib/vnc/loop-state';
import { MessagingPausedError } from '../protection';
import { setBrowserCookies } from '../browser-fetch';

function validCookies(seconds = 3600): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `access_token=${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + seconds })}.sig; JSESSIONID=abc`;
}

let workspace: string;

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'msg-handover-'));
  spawnMock.mockClear();
  Object.assign(h, { queueBusy: false, kioskPort: undefined, kioskActive: false, cookies: '', browserUserId: null, cdpDown: false });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })));
});

afterEach(() => {
  stopSession(workspace);
  vi.unstubAllGlobals();
  fs.rmSync(workspace, { recursive: true, force: true });
});

describe('VNC login hand-over', () => {
  // A parked session without cookies would make cookie-only reads short-circuit and lose the login.
  it('stopForBot drops a session that has no user instead of parking it', async () => {
    h.queueBusy = true;
    expect((await ensureSession(workspace)).status).toBe('browserless');
    await stopForBot(workspace);
    await expect(getMessagingStatus(workspace)).resolves.toMatchObject({ status: 'not_started' });
  });

  it('stopForBot keeps the cookies of a logged-in session in browserless mode', async () => {
    h.kioskPort = 9777;
    h.cookies = validCookies();
    h.browserUserId = 77;
    expect((await ensureSession(workspace)).status).toBe('ready');
    await stopForBot(workspace);
    await expect(getMessagingStatus(workspace)).resolves.toMatchObject({ status: 'browserless', userId: 77 });
  });

  it('adoptVncSession reads the kiosk login even after the session was parked', async () => {
    h.queueBusy = true;
    await ensureSession(workspace);  // parked: browserless, no user
    h.queueBusy = false;
    h.kioskPort = 9777;
    h.kioskActive = true;
    h.cookies = validCookies();
    h.browserUserId = 77;

    await adoptVncSession(workspace);

    await expect(getMessagingStatus(workspace)).resolves.toMatchObject({ status: 'ready', userId: 77 });
    // The saved session keeps every cookie attribute, not only name=value.
    const saved = JSON.parse(fs.readFileSync(path.join(workspace, '.temp', 'login-session.json'), 'utf8')) as { cookieJar?: Array<{ name: string; domain: string; secure?: boolean }> };
    expect(saved.cookieJar?.find((c) => c.name === 'JSESSIONID')).toMatchObject({ domain: '.kleinanzeigen.de', secure: true });
  });

  // The loop hint is about a login that did not work; a session that works makes it stale.
  it('forgets an earlier login-loop report once a session is ready', async () => {
    setLoginLoop(workspace, 'stuck');
    h.kioskPort = 9777;
    h.cookies = validCookies();
    h.browserUserId = 77;

    expect((await ensureSession(workspace)).status).toBe('ready');

    expect(getLoginLoop(workspace)).toBeUndefined();
  });
});

describe('ensureSession while the VNC kiosk starts', () => {
  // Its CDP port is not published yet, but a second Chromium on the profile would kill it.
  it('parks browserless instead of launching its own browser', async () => {
    h.kioskActive = true;
    h.kioskPort = undefined;
    const session = await ensureSession(workspace);
    expect(session.status).toBe('browserless');
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('reports cookie-only reads as needs_login without launching anything', async () => {
    h.kioskActive = true;
    await expect(ensureSession(workspace, { cookieOnly: true })).rejects.toBeInstanceOf(MessagingPausedError);
    expect(spawnMock).not.toHaveBeenCalled();
  });
});

describe('failed automatic login', () => {
  it('throws the typed login_failed pause with the retry time', async () => {
    fs.writeFileSync(path.join(workspace, '.messaging-rules.yaml'), 'mode: auto\nprotection:\n  auto_relogin: true\n');
    h.cdpDown = true;
    const err = await ensureSession(workspace, { automatic: true }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MessagingPausedError);
    expect(err).toMatchObject({ reason: 'login_failed', statusCode: 409 });
    expect((err as MessagingPausedError).nextAttemptAt).toBeGreaterThan(Date.now());
  });
});

describe('browser start with a profile that lost its login', () => {
  // Chrome drops session cookies on restart; the saved session still holds them.
  it('puts the saved cookies back before any password login', async () => {
    const jar = [{ name: 'auth0', value: 'a', domain: 'login.kleinanzeigen.de', path: '/' }];
    fs.mkdirSync(path.join(workspace, '.temp'), { recursive: true });
    fs.writeFileSync(path.join(workspace, '.temp', 'login-session.json'), JSON.stringify({ cookies: validCookies(-60), cookieJar: jar, userId: 77, savedAt: Date.now() }));
    vi.mocked(setBrowserCookies).mockImplementationOnce(async () => {
      h.cookies = validCookies();
      h.browserUserId = 77;
      return true;
    });
    const session = await ensureSession(workspace);
    expect(setBrowserCookies).toHaveBeenCalledWith(expect.any(Number), jar);
    expect(session).toMatchObject({ status: 'ready', userId: 77 });
  });
});

describe('session parked for a bot job before any login', () => {
  const writeSavedSession = () => {
    fs.mkdirSync(path.join(workspace, '.temp'), { recursive: true });
    fs.writeFileSync(path.join(workspace, '.temp', 'login-session.json'), JSON.stringify({ cookies: validCookies(), userId: 77, savedAt: Date.now() }));
  };

  // The bot logs in while messaging waits: its saved cookies must be taken over, not an endless "starting".
  it('takes over the cookies the bot saved while the job still runs', async () => {
    h.queueBusy = true;
    expect(await ensureSession(workspace)).toMatchObject({ status: 'browserless', userId: null });
    writeSavedSession();
    expect(await ensureSession(workspace, { cookieOnly: true })).toMatchObject({ userId: 77 });
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('is logged in from the saved cookies once the job has ended', async () => {
    h.queueBusy = true;
    await ensureSession(workspace);
    writeSavedSession();
    h.queueBusy = false;
    await restartAfterBot(workspace);
    await expect(getMessagingStatus(workspace)).resolves.toMatchObject({ userId: 77 });
  });
});
