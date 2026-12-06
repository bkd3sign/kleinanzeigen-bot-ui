import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { spawnMock, h } = vi.hoisted(() => {
  const { EventEmitter } = require('events') as typeof import('events');
  return {
    spawnMock: vi.fn(() => Object.assign(new EventEmitter(), { pid: 0, kill: () => true, stdout: new EventEmitter(), stderr: new EventEmitter() })),
    h: {
      creds: { username: 'u@example.test', password: 'pw' } as { username: string; password: string } | null,
      loginResult: { success: true } as { success: boolean; error?: string },
      loginState: 'logged_in' as string,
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
  extractCookieObjectsFromCDP: async () => [],
  waitForCdp: async () => {},
  sleep: async () => {},
  openPageSocket: async () => ({ close: () => {} }),
  createCdpClient: () => ({ send: async () => ({}), evaluate: async () => undefined }),
}));
vi.mock('@/lib/browser/stealth', async (orig) => ({ ...(await orig<typeof import('@/lib/browser/stealth')>()), injectStealthScript: async () => {} }));
vi.mock('@/lib/browser/login', async (orig) => ({
  ...(await orig<typeof import('@/lib/browser/login')>()),
  dismissConsentBanner: async () => {},
  fillLoginForm: async () => h.loginResult,
  detectLoginState: async () => h.loginState,
}));
vi.mock('@/lib/yaml/config', () => ({
  readMergedConfig: () => (h.creds ? { login: h.creds } : {}),
}));
vi.mock('@/lib/bot/queue', () => ({ isQueueBusy: () => false }));
vi.mock('@/lib/vnc/lifecycle', () => ({ getVncKioskPort: () => undefined, isVncKioskActive: () => false }));
vi.mock('../browser-fetch', () => ({
  fetchInBrowser: vi.fn(),
  fetchUserIdInBrowser: async () => null,
  setBrowserCookies: vi.fn(),
  renewKaSession: vi.fn(async () => false),
  BrowserFetchOutcomeUnknownError: class extends Error {},
}));
vi.mock('../responder', () => ({ startResponder: vi.fn(), resumeResponderNow: vi.fn() }));

import { ensureSession, stopSession } from '../gateway';

let workspace: string;

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'msg-login-err-'));
  Object.assign(h, { creds: { username: 'u@example.test', password: 'pw' }, loginResult: { success: true }, loginState: 'logged_in' });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })));
});

afterEach(() => {
  stopSession(workspace);
  vi.unstubAllGlobals();
  fs.rmSync(workspace, { recursive: true, force: true });
});

describe('ensureSession login failures reach the API as typed errors', () => {
  it('missing login data: 409 with the German hint', async () => {
    h.creds = null;
    await expect(ensureSession(workspace)).rejects.toMatchObject({
      statusCode: 409,
      message: 'Keine Login-Daten in der Konfiguration. Bitte config.yaml prüfen.',
    });
  });

  it('rejected login form: 502 with the form error', async () => {
    h.loginResult = { success: false, error: 'Login fehlgeschlagen: falsches Passwort' };
    await expect(ensureSession(workspace)).rejects.toMatchObject({ statusCode: 502, message: 'Login fehlgeschlagen: falsches Passwort' });
  });

  it('cookies invalid after the login: 502 with the German text', async () => {
    await expect(ensureSession(workspace)).rejects.toMatchObject({
      statusCode: 502,
      message: 'Login fehlgeschlagen — Cookies ungültig nach Anmeldung.',
    });
  });
});
