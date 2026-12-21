import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';

const { h } = vi.hoisted(() => ({
  h: { dir: '', user: true, jobRunning: false, free: true, jobStartsDuringStop: false, calls: [] as string[] },
}));

vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => (h.user ? { id: 'u1', role: 'user', workspace: h.dir } : null),
}));
vi.mock('@/lib/bot/jobs', () => ({ isWorkspaceJobRunning: () => h.jobRunning }));
vi.mock('@/lib/vnc/lifecycle', () => ({
  stopVncLogin: async () => { h.calls.push('stopVnc'); },
  startVncLogin: async () => { h.calls.push('startVnc'); return { token: 'tok', status: 'ready' }; },
}));
vi.mock('@/lib/messaging/gateway', () => ({ stopSession: () => { h.calls.push('stopMessaging'); } }));
vi.mock('@/lib/bot/browser-cleanup', async (orig) => ({
  ...(await orig<typeof import('@/lib/bot/browser-cleanup')>()),
  ensureProfileFreeForLaunch: async () => { h.calls.push('free'); if (h.jobStartsDuringStop) h.jobRunning = true; return { free: h.free, holders: h.free ? [] : null }; },
}));

import { POST } from '../route';
import { getLoginLoop, setLoginLoop } from '@/lib/vnc/loop-state';

const post = (body?: object) => POST(new NextRequest('http://localhost/api/bot/login-reset', { method: 'POST', body: body ? JSON.stringify(body) : undefined }));
const sessionFile = () => path.join(h.dir, '.temp', 'login-session.json');
const cookieFile = () => path.join(h.dir, '.temp', 'browser-profile', 'Default', 'Cookies');

beforeEach(() => {
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'login-reset-'));
  Object.assign(h, { user: true, jobRunning: false, free: true, jobStartsDuringStop: false, calls: [] });
  fs.mkdirSync(path.dirname(cookieFile()), { recursive: true });
  fs.writeFileSync(cookieFile(), 'x');
  fs.writeFileSync(path.join(h.dir, '.temp', 'browser-profile', 'Default', 'Preferences'), '{}');
  fs.writeFileSync(sessionFile(), '{}');
  setLoginLoop(h.dir, 'stuck');
});
afterEach(() => fs.rmSync(h.dir, { recursive: true, force: true }));

describe('POST /api/bot/login-reset', () => {
  it('requires a login', async () => {
    h.user = false;
    expect((await post()).status).toBe(401);
    expect(fs.existsSync(sessionFile())).toBe(true);
  });

  it('stops the login window and messaging first, then deletes only the login state', async () => {
    const res = await post();
    expect(res.status).toBe(200);
    expect(h.calls).toEqual(['stopVnc', 'stopMessaging', 'free']);
    expect(fs.existsSync(sessionFile())).toBe(false);
    expect(fs.existsSync(cookieFile())).toBe(false);
    expect(fs.existsSync(path.join(h.dir, '.temp', 'browser-profile', 'Default', 'Preferences'))).toBe(true);
    expect(getLoginLoop(h.dir)).toBeUndefined();
  });

  it('opens a fresh login window when asked to restart', async () => {
    const res = await post({ restart: true });
    expect(await res.json()).toMatchObject({ ok: true, token: 'tok', status: 'ready' });
    expect(h.calls).toEqual(['stopVnc', 'stopMessaging', 'free', 'startVnc']);
  });

  // The profile is deleted from under nobody: a browser that survived every kill means no reset.
  it('refuses and deletes nothing when a browser still holds the profile', async () => {
    h.free = false;
    const res = await post();
    expect(res.status).toBe(409);
    expect((await res.json()).detail).toContain('Browser');
    expect(fs.existsSync(sessionFile())).toBe(true);
    expect(fs.existsSync(cookieFile())).toBe(true);
  });

  // Stopping everything takes seconds; a job queued meanwhile owns the profile now.
  it('re-checks for a bot job right before deleting', async () => {
    h.jobStartsDuringStop = true;
    const res = await post();
    expect(res.status).toBe(409);
    expect((await res.json()).detail).toContain('Bot-Lauf');
    expect(fs.existsSync(cookieFile())).toBe(true);
    expect(h.calls).not.toContain('startVnc');
  });

  it('refuses while a bot job runs and touches nothing', async () => {
    h.jobRunning = true;
    const res = await post();
    expect(res.status).toBe(409);
    expect((await res.json()).detail).toContain('Bot-Lauf');
    expect(h.calls).toEqual([]);
    expect(fs.existsSync(sessionFile())).toBe(true);
    expect(fs.existsSync(cookieFile())).toBe(true);
  });

  it('rejects a malformed body', async () => {
    expect((await post({ restart: 'yes' })).status).toBe(400);
    expect(h.calls).toEqual([]);
  });
});
