import { protectionOn } from '@/lib/publish-throttle/__tests__/protection';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import type { QueueEntry } from '@/types/publish-throttle';

const h = vi.hoisted(() => ({
  user: { value: null as null | { id: string; role: string; workspace: string } },
  users: {} as Record<string, { ws: string; display_name?: string; email: string }>,
  releaseNow: vi.fn(),
  resumeAccountAsAdmin: vi.fn(),
  liftAllCaptchaStops: vi.fn(),
  resumeAdminPause: vi.fn(),
  pauseAllQueues: vi.fn(),
  jobs: new Map<string, Record<string, unknown>>(),
  quota: { value: null as null | { free: number; percent: number; used: number; limit: number } },
}));

vi.mock('@/lib/auth/middleware', async (original) => {
  const { ApiError } = await import('@/lib/security/validation'); // the factory is hoisted above static imports
  return {
    ...(await original<Record<string, unknown>>()),
    getCurrentUser: async () => {
      if (!h.user.value) throw new ApiError(401, 'Anmeldung erforderlich');
      return h.user.value;
    },
  };
});
vi.mock('@/lib/yaml/users', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadUsers: () => ({ users: Object.entries(h.users).map(([id, u]) => ({ id, email: u.email, display_name: u.display_name })) }),
  getUserWorkspace: (id: string) => h.users[id].ws,
}));
vi.mock('@/lib/publish-throttle/runtime', () => ({ holdEnd: () => 0, releaseNow: h.releaseNow, resumeAccountAsAdmin: h.resumeAccountAsAdmin, liftAllCaptchaStops: h.liftAllCaptchaStops, resumeAdminPause: h.resumeAdminPause, pauseAllQueues: h.pauseAllQueues }));
vi.mock('@/lib/stats/quota', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), generalQuotaSnapshot: () => h.quota.value }));
vi.mock('@/lib/bot/jobs', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), jobs: h.jobs }));

import { GET, POST } from '../route';
import { recordPublished, writeQueue } from '@/lib/publish-throttle/store';

let ws: string;
let other: string;
const entry = (file: string): QueueEntry => ({
  file, kind: 'new', enqueuedAt: '2026-12-13T09:00:00.000Z', feesConfirmed: false, source: 'manual', inGeneralQuota: false, keepOld: false,
});
const get = () => GET(new NextRequest('http://localhost/api/admin/publish-queues'));
const post = (body: unknown) => POST(new NextRequest('http://localhost/api/admin/publish-queues', { method: 'POST', body: JSON.stringify(body) }));

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-admin-'));
  other = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-admin-other-'));
  process.env.BOT_DIR = ws;
  protectionOn(ws);
  h.users = { u1: { ws, email: 'one@example.com', display_name: 'Eins' }, u2: { ws: other, email: 'two@example.com' } };
  h.user.value = { id: 'admin', role: 'admin', workspace: ws };
  h.releaseNow.mockReset().mockReturnValue(new Map());
  h.resumeAccountAsAdmin.mockReset();
  h.liftAllCaptchaStops.mockReset();
  h.resumeAdminPause.mockReset();
  h.pauseAllQueues.mockReset().mockReturnValue(2);
  h.quota.value = null;
  h.jobs.clear();
});
afterEach(async () => {
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
  fs.rmSync(other, { recursive: true, force: true });
});

describe('GET /api/admin/publish-queues', () => {
  it('requires a signed-in user and an admin', async () => {
    h.user.value = null;
    expect((await get()).status).toBe(401);
    h.user.value = { id: 'u1', role: 'user', workspace: ws };
    expect((await get()).status).toBe(403);
  });

  it('lists accounts with their queue state and never ad files', async () => {
    await writeQueue(ws, { entries: [entry('ads/secret-title.yaml'), entry('ads/b.yaml')], reserved: [] });
    await writeQueue(other, { entries: [entry('ads/c.yaml')], reserved: [], stop: { reason: 'captcha', since: '2026-12-13T10:00:00.000Z' } });
    const res = await get();
    const text = JSON.stringify(await res.clone().json());
    expect(text).not.toContain('secret-title');
    expect(text).not.toContain('.yaml');
    const accounts = (await res.json()).accounts as { user: string; waiting: number; stop?: string }[];
    expect(accounts).toEqual(expect.arrayContaining([
      expect.objectContaining({ user: 'Eins', waiting: 2 }),
      expect.objectContaining({ user: 'two@example.com', waiting: 1, stop: 'captcha' }),
    ]));
  });

  it('leaves out accounts without entries or a stop', async () => {
    expect((await (await get()).json()).accounts).toEqual([]);
  });

  it('tells what a failed stop waits for', async () => {
    await writeQueue(other, { entries: [entry('ads/c.yaml')], reserved: [], stop: { reason: 'failed', detail: 'payment', since: '2026-12-13T10:00:00.000Z' } });
    const accounts = (await (await get()).json()).accounts as { stop?: string; stop_detail?: string }[];
    expect(accounts).toEqual([expect.objectContaining({ stop: 'failed', stop_detail: 'payment' })]);
  });

  it('shows an account the admin paused, also when nothing waits there', async () => {
    await writeQueue(other, { entries: [], reserved: [], adminPaused: { since: '2026-12-13T10:00:00.000Z' } });
    const accounts = (await (await get()).json()).accounts as { waiting: number; admin_paused?: boolean }[];
    expect(accounts).toEqual([expect.objectContaining({ waiting: 0, admin_paused: true })]);
  });

  it('counts published ads per account in the window and reports running batches and the captcha auto resume', async () => {
    protectionOn(ws, { per_window: 20, window_hours: 2, captcha_resume_hours: 6 });
    const recent = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    await recordPublished({ at: recent(10), workspace: ws, count: 5 });
    await recordPublished({ at: recent(30), workspace: other, count: 3 });
    await recordPublished({ at: recent(300), workspace: ws, count: 9 });
    await writeQueue(ws, { entries: [entry('ads/secret-title.yaml')], reserved: ['ads/running-title.yaml', 'ads/b.yaml'] });
    await writeQueue(other, { entries: [entry('ads/c.yaml')], reserved: [], stop: { reason: 'captcha', since: new Date().toISOString() } });
    const res = await get();
    const body = await res.clone().json();
    expect(JSON.stringify(body)).not.toContain('title');
    expect(body).toMatchObject({ scope: 'shared', per_window: 20, window_hours: 2, window: { used: 10, limit: 20 } });
    expect(body.window.free_at).toBeUndefined();
    const [first, second] = body.accounts as Record<string, unknown>[];
    expect(first).toMatchObject({ user: 'Eins', window_used: 7, running_count: 2 });
    expect(first.captcha_resume_at).toBeUndefined();
    expect(second).toMatchObject({ window_used: 3, running_count: 0, stop: 'captcha' });
    expect(typeof second.captcha_resume_at).toBe('string');
  });

  it('shared scope: a full window names when the oldest counted publish leaves it', async () => {
    protectionOn(ws, { per_window: 10, window_hours: 2 });
    const oldest = new Date(Date.now() - 60 * 60_000);
    await recordPublished({ at: oldest.toISOString(), workspace: ws, count: 4 });
    await recordPublished({ at: new Date(Date.now() - 10 * 60_000).toISOString(), workspace: other, count: 6 });
    const body = await (await get()).json();
    expect(body.window).toEqual({ used: 10, limit: 10, free_at: new Date(oldest.getTime() + 2 * 3_600_000).toISOString() });
  });
  it('a batch that alone fills the shared window still names when a slot frees', async () => {
    protectionOn(ws, { per_window: 5, window_hours: 2 });
    await writeQueue(ws, { entries: [], reserved: ['a.yaml', 'b.yaml', 'c.yaml', 'd.yaml', 'e.yaml'] });
    const before = Date.now();
    const { window } = await (await get()).json();
    expect(window).toMatchObject({ used: 5, limit: 5 });
    expect(Date.parse(window.free_at) - before).toBeGreaterThanOrEqual(2 * 3_600_000 - 5_000);
  });

  it('per-account scope counts published plus reserved files per account', async () => {
    protectionOn(ws, { per_window: 20, scope: 'account', window_hours: 2 });
    await recordPublished({ at: new Date(Date.now() - 10 * 60_000).toISOString(), workspace: ws, count: 12 });
    await writeQueue(ws, { entries: [], reserved: ['a.yaml', 'b.yaml', 'c.yaml', 'd.yaml'] });
    const accounts = (await (await get()).json()).accounts as { window_used?: number }[];
    expect(accounts).toEqual([expect.objectContaining({ window_used: 16 })]);
  });

  it('orders accounts: on now first, then by next start, then those without a start', async () => {
    const third = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-admin-third-'));
    h.users = { ...h.users, u3: { ws: third, email: 'three@example.com', display_name: 'Drei' } };
    protectionOn(ws, { per_window: 5, window_hours: 2 });
    // u2 (other) waits behind the full window; u1 (ws) holds a stop and no start; u3 runs now.
    await recordPublished({ at: new Date(Date.now() - 10 * 60_000).toISOString(), workspace: ws, count: 5 });
    await writeQueue(other, { entries: [entry('ads/c.yaml')], reserved: [] });
    await writeQueue(ws, { entries: [], reserved: [], adminPaused: { since: '2026-12-13T10:00:00.000Z' } });
    await writeQueue(third, { entries: [], reserved: ['x.yaml'] });
    h.jobs.set('r', { workspace: third, command: 'publish --ads=due', status: 'running' });
    try {
      const accounts = (await (await get()).json()).accounts as { user: string; next_start_at?: string }[];
      expect(accounts.map((a) => a.user)).toEqual(['Drei', 'two@example.com', 'Eins']);
      expect(accounts[1].next_start_at).toBeDefined();
    } finally {
      fs.rmSync(third, { recursive: true, force: true });
    }
  });

  it('without a limit there is no window count', async () => {
    await writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [] });
    const [account] = (await (await get()).json()).accounts as { window_used?: number }[];
    expect(account.window_used).toBeUndefined();
  });

  it('takes the run state from the account\'s publish jobs, not from its reserved files', async () => {
    await writeQueue(ws, { entries: [], reserved: ['a.yaml'] });
    await writeQueue(other, { entries: [], reserved: ['b.yaml'] });
    const stateOf = async () => ((await (await get()).json()).accounts as { run_state?: string; running_count: number }[]);
    expect(await stateOf()).toEqual([expect.objectContaining({ running_count: 1 }), expect.objectContaining({ running_count: 1 })]);
    expect((await stateOf()).every((a) => a.run_state === undefined)).toBe(true);
    h.jobs.set('q', { workspace: ws, command: 'publish --ads=due', status: 'queued' });
    h.jobs.set('r', { workspace: other, command: 'publish --ads=due', status: 'running' });
    h.jobs.set('x', { workspace: other, command: 'update --ads=all', status: 'mfa_required', mfa_required: true });
    expect((await stateOf()).map((a) => a.run_state)).toEqual(['queued', 'running']);
    h.jobs.set('m', { workspace: other, command: 'publish --ads=due', status: 'mfa_required', mfa_required: true });
    expect((await stateOf()).map((a) => a.run_state)).toEqual(['queued', 'mfa']);
  });

  it('per-account scope has no shared window; no limit has none either', async () => {
    protectionOn(ws, { per_window: 10, scope: 'account' });
    let body = await (await get()).json();
    expect(body).toMatchObject({ scope: 'account', per_window: 10 });
    expect(body.window).toBeUndefined();
    protectionOn(ws, { per_window: null });
    body = await (await get()).json();
    expect(body.per_window).toBeNull();
    expect(body.window).toBeUndefined();
  });

  it('adds the general quota when known and lists an account with quota but nothing waiting', async () => {
    h.quota.value = { free: 4, percent: 96, used: 96, limit: 100 };
    await writeQueue(other, { entries: [entry('ads/c.yaml')], reserved: [] });
    const accounts = (await (await get()).json()).accounts as { user: string; waiting: number; quota?: unknown }[];
    expect(accounts).toEqual(expect.arrayContaining([
      expect.objectContaining({ user: 'Eins', waiting: 0, quota: { used: 96, limit: 100 } }),
      expect.objectContaining({ user: 'two@example.com', waiting: 1, quota: { used: 96, limit: 100 } }),
    ]));
    h.quota.value = null;
    expect((await (await get()).json()).accounts[0].quota).toBeUndefined();
  });
});

describe('POST /api/admin/publish-queues', () => {
  it('requires a signed-in user and an admin', async () => {
    h.user.value = null;
    expect((await post({ action: 'pause-all' })).status).toBe(401);
    h.user.value = { id: 'u1', role: 'user', workspace: ws };
    expect((await post({ action: 'pause-all' })).status).toBe(403);
    expect(h.pauseAllQueues).not.toHaveBeenCalled();
  });

  it('pauses every account with entries', async () => {
    expect(await (await post({ action: 'pause-all' })).json()).toEqual({ ok: true, paused: 2 });
  });

  it('resumes one account as admin (lifting captcha for everyone) and lifts its admin pause too', async () => {
    expect((await post({ action: 'resume', workspace: 'u2' })).status).toBe(200);
    expect(h.resumeAccountAsAdmin).toHaveBeenCalledWith(other);
    expect(h.resumeAdminPause).toHaveBeenCalledWith(other);
    expect(h.releaseNow).toHaveBeenCalledWith('resume', other);
  });

  it('„resume-all“ lifts every admin pause and releases what the limits allow; users cannot call it', async () => {
    h.user.value = { id: 'u1', role: 'user', workspace: ws };
    expect((await post({ action: 'resume-all' })).status).toBe(403);
    expect(h.resumeAdminPause).not.toHaveBeenCalled();
    h.user.value = { id: 'admin', role: 'admin', workspace: ws };
    expect((await post({ action: 'resume-all' })).status).toBe(200);
    expect(h.resumeAdminPause).toHaveBeenCalledWith();
    expect(h.liftAllCaptchaStops).toHaveBeenCalledTimes(1);
    expect(h.releaseNow).toHaveBeenCalledWith('resume');
  });

  it('rejects an unknown action and a resume without account', async () => {
    expect((await post({ action: 'nope' })).status).toBe(400);
    expect((await post({ action: 'resume' })).status).toBe(400);
  });
});
