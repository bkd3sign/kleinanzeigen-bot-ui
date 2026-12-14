import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';

let dir = '';
const currentUser = { id: 'u', email: 'u@example.test', role: 'user', workspace: '' };
vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: vi.fn(async () => currentUser) }));
vi.mock('@/lib/yaml/users', () => ({
  loadUsers: () => ({ users: [{ id: 'u' }, { id: 'admin' }, { id: 'v' }] }),
  saveUsers: vi.fn(),
  getUserWorkspace: (id: string) => `/ws/${id}`,
  isEmailTaken: () => false,
  ensureJwtSecret: () => 'secret',
}));
vi.mock('@/lib/bot/auto-visible', () => ({ clearAutoVisible: vi.fn() }));
const releaseNow = vi.hoisted(() => vi.fn(() => new Map<string, unknown>()));
const resumeAccount = vi.hoisted(() => vi.fn());
const freeWaitingMfaReservations = vi.hoisted(() => vi.fn());
const initScheduler = vi.hoisted(() => vi.fn());
vi.mock('@/lib/publish-throttle/runtime', () => ({ releaseNow, resumeAccount, freeWaitingMfaReservations }));
vi.mock('@/lib/bot/scheduler', () => ({ initScheduler }));

import { GET, PUT } from '../route';

const prevBotDir = process.env.BOT_DIR;
const prevBotCmd = process.env.BOT_CMD;
const block = { enabled: true, per_window: 10, window_hours: 4, scope: 'account', resume_at_percent: 80, captcha_resume_hours: 12 };
const put = (body: unknown) =>
  PUT(new NextRequest('http://localhost/api/system/config', { method: 'PUT', body: JSON.stringify(body) }));
const get = () => GET(new NextRequest('http://localhost/api/system/config'));

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'config-route-'));
  // A missing binary makes the config reader use its built-in defaults; the real bot is never started.
  process.env.BOT_CMD = path.join(os.tmpdir(), 'no-such-bot-binary');
  process.env.BOT_DIR = dir;
  currentUser.workspace = dir;
  currentUser.role = 'user';
});

afterEach(() => {
  if (prevBotDir === undefined) delete process.env.BOT_DIR;
  else process.env.BOT_DIR = prevBotDir;
  if (prevBotCmd === undefined) delete process.env.BOT_CMD;
  else process.env.BOT_CMD = prevBotCmd;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('publish_limit in /api/system/config', () => {
  it('rejects a non-admin write with 403 and leaves the file untouched', async () => {
    const res = await put({ publish_limit: block });
    expect(res.status).toBe(403);
    expect(fs.existsSync(path.join(dir, 'config.yaml'))).toBe(false);
  });

  it('stores the block in the root config.yaml for an admin', async () => {
    currentUser.role = 'admin';
    const res = await put({ publish_limit: block });
    expect(res.status).toBe(200);
    expect(fs.readFileSync(path.join(dir, 'config.yaml'), 'utf-8')).toMatch(/publish_limit:\n\s+enabled: true\n\s+per_window: 10\n\s+window_hours: 4\n\s+scope: account\n\s+resume_at_percent: 80\n\s+captcha_resume_hours: 12/);
  });

  it('rejects out-of-range values with 400', async () => {
    currentUser.role = 'admin';
    expect((await put({ publish_limit: { ...block, per_window: 30 } })).status).toBe(400);
    expect((await put({ publish_limit: { ...block, window_hours: 24 } })).status).toBe(400);
    expect((await put({ publish_limit: { ...block, captcha_resume_hours: 3 } })).status).toBe(400);
  });

  it('returns the stored limit and the read-only meta to admins only', async () => {
    currentUser.role = 'admin';
    await put({ publish_limit: block });
    fs.appendFileSync(path.join(dir, 'config.yaml'), 'captcha:\n  auto_restart: true\n  restart_delay: 2h\n');
    const admin = await (await get()).json();
    expect(admin.publish_limit).toEqual(block);
    expect(admin.publish_limit_meta).toEqual({ accounts: 3, auto_restart: true, restart_delay: '2h' });

    currentUser.role = 'user';
    const user = await (await get()).json();
    expect(user.publish_limit).toBeUndefined();
    expect(user.publish_limit_meta).toBeUndefined();
  });

  it('lets the waiting ads start under the new limit, only when the limit changed', async () => {
    currentUser.role = 'admin';
    await put({ publish_limit: block });
    expect(releaseNow).toHaveBeenCalledWith('settings');
    releaseNow.mockClear();

    await put({ publish_limit: block });
    await put({ ad_defaults: { price_type: 'FIXED' } });
    expect(releaseNow).not.toHaveBeenCalled();

    await put({ publish_limit: { ...block, per_window: 20 } });
    expect(releaseNow).toHaveBeenCalledTimes(1);
  });

  it('registers the schedules again only when the switch changed (their time zone depends on it)', async () => {
    currentUser.role = 'admin';
    await put({ publish_limit: { ...block, enabled: false } });
    initScheduler.mockClear();
    await put({ publish_limit: { ...block, enabled: false, per_window: 20 } });
    expect(initScheduler).not.toHaveBeenCalled();
    await put({ publish_limit: { ...block, enabled: true } });
    expect(initScheduler).toHaveBeenCalledTimes(1);
  });

  it('clears stops, holds and marks of every queue workspace when the switch flips either way, before the release, and not otherwise', async () => {
    currentUser.role = 'admin';
    await put({ publish_limit: { ...block, enabled: false } });
    resumeAccount.mockClear();
    releaseNow.mockClear();
    await put({ publish_limit: { ...block, enabled: true } });
    expect(resumeAccount.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['/ws/u', '/ws/admin', '/ws/v', dir]));
    expect(resumeAccount.mock.invocationCallOrder[0]).toBeLessThan(releaseNow.mock.invocationCallOrder[0]);
    resumeAccount.mockClear();
    await put({ publish_limit: { ...block, enabled: true, per_window: 20 } });
    expect(resumeAccount).not.toHaveBeenCalled();
    await put({ publish_limit: { ...block, enabled: false } });
    expect(resumeAccount).toHaveBeenCalled();
  });

  it('frees the reservations of jobs waiting for an MFA code when the switch flips to off, not when it flips on', async () => {
    currentUser.role = 'admin';
    await put({ publish_limit: { ...block, enabled: true } });
    freeWaitingMfaReservations.mockClear();
    await put({ publish_limit: { ...block, enabled: false } });
    expect(freeWaitingMfaReservations).toHaveBeenCalledTimes(1);
    await put({ publish_limit: { ...block, enabled: true } });
    expect(freeWaitingMfaReservations).toHaveBeenCalledTimes(1);
  });

  it('re-releases when only the captcha cooldown changed', async () => {
    currentUser.role = 'admin';
    await put({ publish_limit: block });
    releaseNow.mockClear();
    await put({ publish_limit: { ...block, captcha_resume_hours: 0 } });
    expect(releaseNow).toHaveBeenCalledWith('settings');
  });

  it('reports how many waiting ads the new limit started', async () => {
    currentUser.role = 'admin';
    releaseNow.mockReturnValueOnce(new Map<string, unknown>([
      ['/ws/u', { release: { files: ['a', 'b'] }, jobs: [{}] }],
      ['/ws/v', { release: { files: ['c'] }, jobs: [] }],
    ]));
    expect(await (await put({ publish_limit: block })).json()).toEqual({ status: 'ok', started: 2 });
    releaseNow.mockClear();
    expect(await (await put({ ad_defaults: { price_type: 'FIXED' } })).json()).toEqual({ status: 'ok', started: 0 });
  });
});
