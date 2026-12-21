import { protectionOn } from '@/lib/publish-throttle/__tests__/protection';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import type { QueueEntry } from '@/types/publish-throttle';

const h = vi.hoisted(() => ({
  user: { value: null as null | { id: string; role: string; workspace: string } },
  users: {} as Record<string, string>,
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
  loadUsers: () => ({ users: Object.keys(h.users).map((id) => ({ id })) }),
  getUserWorkspace: (id: string) => h.users[id],
}));
vi.mock('@/lib/publish-throttle/runtime', () => ({ holdEnd: () => 0, releaseNow: vi.fn(), resumeAccount: vi.fn(), checkQuotaNow: vi.fn(), pauseAllQueues: vi.fn() }));

import { DELETE, GET } from '../route';
import { readQueue, writeQueue } from '@/lib/publish-throttle/store';

let ws: string;
const entry = (file: string): QueueEntry => ({
  file, kind: 'new', enqueuedAt: '2026-12-13T09:00:00.000Z', feesConfirmed: false, source: 'manual', inGeneralQuota: false, keepOld: false,
});
const req = (method: string) => new NextRequest('http://localhost/api/publish-queue', { method });

beforeEach(async () => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-route-'));
  process.env.BOT_DIR = ws;
  protectionOn(ws);
  h.users = { u1: ws };
  h.user.value = { id: 'u1', role: 'user', workspace: ws };
});
afterEach(async () => {
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
});

describe('GET /api/publish-queue', () => {
  it('requires a signed-in user', async () => {
    h.user.value = null;
    expect((await GET(req('GET'))).status).toBe(401);
  });

  it('lists the own waiting files NFC-normalized', async () => {
    await writeQueue(ws, { entries: [entry('ads/a\u0308.yaml')], reserved: [] });
    const body = await (await GET(req('GET'))).json();
    expect(body.waiting).toBe(1);
    expect(body.entries).toEqual([{ file: 'ads/\u00e4.yaml' }]);
  });

  it('reads no quota numbers while nothing waits and nothing is stopped', async () => {
    expect((await (await GET(req('GET'))).json()).quota).toBeNull();
  });

  it('carries the general quota numbers and the resume threshold while ads wait, null numbers while unknown', async () => {
    await writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [] });
    const body = await (await GET(req('GET'))).json();
    expect(body.quota).toEqual({ used: null, limit: null, free: null, checked_at: null, resume_at_percent: 100 });
  });

  it('says whether the protection is on, and shows nothing waiting or stopped while it is off', async () => {
    await writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], stop: { reason: 'captcha', since: '2026-12-13T10:00:00.000Z' }, adminPaused: { since: '2026-12-13T10:00:00.000Z' } });
    expect(await (await GET(req('GET'))).json()).toMatchObject({ enabled: true, waiting: 1, stop: { reason: 'captcha' } });

    protectionOn(ws, { enabled: false });
    const off = await (await GET(req('GET'))).json();
    expect(off).toMatchObject({ enabled: false, waiting: 0, entries: [] });
    expect(off.stop).toBeUndefined();
    expect(off.admin_paused).toBeUndefined();
    expect(off.wait_reason).toBeUndefined();
  });

  it('names the number of accounts while the admin pause holds the queue, so the bar knows what „Fortsetzen“ lifts', async () => {
    await writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], adminPaused: { since: '2026-12-13T10:00:00.000Z' } });
    expect((await (await GET(req('GET'))).json()).accounts).toBe(1);
    h.users = { u1: ws, u2: ws };
    expect((await (await GET(req('GET'))).json()).accounts).toBe(2);
    await writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [] });
    expect((await (await GET(req('GET'))).json()).accounts).toBeUndefined();
  });

  it('names the end of a captcha pause only while an automatic resume is due', async () => {
    const since = '2026-12-13T10:00:00.000Z';
    await writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], stop: { reason: 'captcha', since } });
    expect((await (await GET(req('GET'))).json()).auto_resume_at).toBe('2026-12-13T16:00:00.000Z');
    await writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], stop: { reason: 'captcha', since, final: true } });
    expect((await (await GET(req('GET'))).json()).auto_resume_at).toBeUndefined();
  });
});

describe('DELETE /api/publish-queue', () => {
  it('requires a signed-in user', async () => {
    h.user.value = null;
    expect((await DELETE(req('DELETE'))).status).toBe(401);
  });

  it('clears the waiting entries but never the reserved files of a running batch', async () => {
    await writeQueue(ws, { entries: [entry('ads/a.yaml'), entry('ads/b.yaml')], reserved: ['ads/c.yaml'] });
    const body = await (await DELETE(req('DELETE'))).json();
    expect(body).toMatchObject({ ok: true, removed: 2 });
    expect(readQueue(ws)).toMatchObject({ entries: [], reserved: ['ads/c.yaml'] });
  });
});
