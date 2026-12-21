import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { NextRequest } from 'next/server';
import { queueEntry, setLimit, stopOf, writeAd } from '../../__tests__/queue-fixtures';


const h = vi.hoisted(() => ({
  user: { value: null as null | { id: string; role: string; workspace: string } },
  users: {} as Record<string, string>,
  startJob: vi.fn(),
  /** Free general-quota slots Kleinanzeigen reports; null = unknown. */
  free: null as number | null,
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
vi.mock('@/lib/bot/jobs', () => ({ startJob: h.startJob, recordSkippedJob: vi.fn(), jobs: new Map(), withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/push/messages', () => ({ notifyCaptchaStop: vi.fn(), notifyPublishFailedStop: vi.fn(), notifyQuotaStop: vi.fn(), notifyQuotaResume: vi.fn() }));
vi.mock('@/lib/publish-throttle/quota-brake', () => ({ refreshQuotaForRelease: vi.fn(async () => ({ freeQuota: null, quotaPercent: null, used: null, limit: null })) }));
vi.mock('@/lib/publish-throttle/fees', () => ({ paidScheduledAds: () => [] }));
vi.mock('@/lib/ka/fee-check', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), feeStopsText: () => 'Auto' }));
vi.mock('@/lib/stats/quota', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  generalQuotaSnapshot: () => (h.free === null ? null : { free: h.free, used: 10 - h.free, limit: 10, percent: ((10 - h.free) / 10) * 100 }),
}));

import { POST } from '../route';
import { readQueue, recordPublished, writeQueue } from '@/lib/publish-throttle/store';

const NOW = new Date('2026-12-13T12:00:00.000Z');
let ws: string;
let other: string;
const post = (body?: unknown) => POST(new NextRequest('http://localhost/api/publish-queue/ignore-limit', { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }));
const startedFiles = (n: number): string[] => (h.startJob.mock.calls[n][5] as { files: string[] }).files;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-ignore-'));
  other = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-ignore-other-'));
  process.env.BOT_DIR = ws;
  delete (globalThis as { __publishThrottle?: unknown }).__publishThrottle;
  h.users = { u1: ws, u2: other };
  h.user.value = { id: 'admin', role: 'admin', workspace: ws };
  h.free = null;
  h.startJob.mockReset().mockImplementation((command: string, workspace: string, userId: string, _by: unknown, _vis: unknown, options: object) => ({
    job_id: `j${h.startJob.mock.calls.length}`, command, workspace, user_id: userId, ...options,
  }));
  setLimit(ws, 5, 'shared');
});
afterEach(async () => {
  clearTimeout((globalThis as { __publishThrottle?: { timer?: NodeJS.Timeout } }).__publishThrottle?.timer);
  vi.useRealTimers();
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
  fs.rmSync(other, { recursive: true, force: true });
});

describe('POST /api/publish-queue/ignore-limit', () => {
  it('requires a signed-in user', async () => {
    h.user.value = null;
    expect((await post()).status).toBe(401);
  });

  it('is for admins only', async () => {
    h.user.value = { id: 'u1', role: 'user', workspace: ws };
    expect((await post()).status).toBe(403);
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('answers 409 while a captcha stop holds the account', async () => {
    await writeQueue(ws, { entries: [queueEntry(writeAd(ws, 'a'))], reserved: [], stop: stopOf('captcha') });
    const res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'Captcha-Stopp zuerst fortsetzen' });
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('answers 409 in shared scope when the account carries the hold of another account\'s captcha', async () => {
    await writeQueue(ws, { entries: [queueEntry(writeAd(ws, 'a'))], reserved: [], captchaHold: { since: '2026-12-13T10:00:00.000Z', source: other } });
    expect((await post()).status).toBe(409);
    expect(h.startJob).not.toHaveBeenCalled();
  });
  it('starts despite a leftover captcha stop when the protection is off (hand-edited config)', async () => {
    fs.writeFileSync(path.join(ws, 'config.yaml'), yaml.dump({ publish_limit: { enabled: false, per_window: 5, window_hours: 3, scope: 'shared', resume_at_percent: 100 } }));
    await writeQueue(ws, { entries: [queueEntry(writeAd(ws, 'a'))], reserved: [], stop: stopOf('captcha') });
    const body = await (await post()).json();
    expect(body).toEqual({ ok: true, started: 1, waiting: 0 });
  });
  it('starts past a full window, but only as many ads as the quota has free slots', async () => {
    const files = ['a', 'b', 'c'].map((n) => writeAd(ws, n));
    await writeQueue(ws, { entries: files.map((f) => queueEntry(f, true)), reserved: [] });
    await recordPublished({ at: '2026-12-13T11:00:00.000Z', workspace: ws, count: 5 });
    h.free = 2;
    const body = await (await post()).json();
    expect(body).toEqual({ ok: true, started: 2, waiting: 1 });
    expect(h.startJob).toHaveBeenCalledTimes(1);
    expect(startedFiles(0)).toEqual(files.slice(0, 2));
    expect(readQueue(ws).entries.map((e) => e.file)).toEqual([files[2]]);
  });

  it('starts nothing while the quota has no free slot', async () => {
    await writeQueue(ws, { entries: [queueEntry(writeAd(ws, 'a'), true)], reserved: [] });
    h.free = 0;
    expect(await (await post()).json()).toEqual({ ok: true, started: 0, waiting: 1 });
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('ignores a captcha stop of another account in account scope', async () => {
    setLimit(ws, 5, 'account');
    await writeQueue(ws, { entries: [queueEntry(writeAd(ws, 'a'))], reserved: [] });
    await writeQueue(other, { entries: [queueEntry(writeAd(other, 'b'))], reserved: [], stop: stopOf('captcha') });
    expect((await (await post()).json()).started).toBe(1);
    expect(h.startJob.mock.calls[0][1]).toBe(ws);
  });

  it('lets an admin target the account of a user', async () => {
    setLimit(ws, 5, 'account');
    await writeQueue(ws, { entries: [queueEntry(writeAd(ws, 'a'))], reserved: [] });
    const file = writeAd(other, 'b');
    await writeQueue(other, { entries: [queueEntry(file)], reserved: [] });
    const body = await (await post({ workspace: 'u2' })).json();
    expect(body).toEqual({ ok: true, started: 1, waiting: 0 });
    expect(h.startJob.mock.calls).toHaveLength(1);
    expect(h.startJob.mock.calls[0][1]).toBe(other);
    expect(readQueue(ws).entries).toHaveLength(1);
  });
});
