import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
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
const post = (body?: unknown) => POST(new NextRequest('http://localhost/api/publish-queue/resume', { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }));
const startedWorkspaces = (): string[] => h.startJob.mock.calls.map((c) => c[1] as string);
const waiting = (dir: string, name: string, inGeneralQuota = false) => writeQueue(dir, { entries: [queueEntry(writeAd(dir, name), inGeneralQuota)], reserved: [] });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-resume-'));
  other = fs.mkdtempSync(path.join(os.tmpdir(), 'pq-resume-other-'));
  process.env.BOT_DIR = ws;
  delete (globalThis as { __publishThrottle?: unknown }).__publishThrottle;
  h.users = { u1: ws, u2: other };
  h.user.value = { id: 'u1', role: 'user', workspace: ws };
  h.free = null;
  h.startJob.mockReset().mockImplementation((command: string, workspace: string, userId: string, _by: unknown, _vis: unknown, options: object) => ({
    job_id: `j${h.startJob.mock.calls.length}`, command, workspace, user_id: userId, ...options,
  }));
  setLimit(ws, null, 'account');
});
afterEach(async () => {
  clearTimeout((globalThis as { __publishThrottle?: { timer?: NodeJS.Timeout } }).__publishThrottle?.timer);
  vi.useRealTimers();
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
  fs.rmSync(other, { recursive: true, force: true });
});

describe('POST /api/publish-queue/resume', () => {
  it('requires a signed-in user', async () => {
    h.user.value = null;
    expect((await post()).status).toBe(401);
  });

  it('lifts the stop and starts what the limits allow', async () => {
    const file = writeAd(ws, 'a');
    await writeQueue(ws, { entries: [queueEntry(file)], reserved: [], stop: stopOf('captcha'), failures: 2 });
    const body = await (await post()).json();
    expect(body).toMatchObject({ ok: true, started: 1 });
    expect((h.startJob.mock.calls[0][5] as { files: string[] }).files).toEqual([file]);
    expect(readQueue(ws).stop).toBeUndefined();
    expect(readQueue(ws).failures).toBeUndefined();
  });

  it('lifts the stop but still honours the time window', async () => {
    setLimit(ws, 5, 'account');
    await recordPublished({ at: '2026-12-13T11:00:00.000Z', workspace: ws, count: 5 });
    await writeQueue(ws, { entries: [queueEntry(writeAd(ws, 'a'))], reserved: [], stop: stopOf('cancelled') });
    const body = await (await post()).json();
    expect(body).toEqual({ ok: true, started: 0, next_start_at: '2026-12-13T14:00:00.000Z' });
    expect(readQueue(ws).stop).toBeUndefined();
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('never lifts a quota stop', async () => {
    h.free = 0;
    await writeQueue(ws, { entries: [queueEntry(writeAd(ws, 'a'), true)], reserved: [], stop: { ...stopOf('quota'), used: 10, limit: 10 } });
    expect((await (await post()).json()).started).toBe(0);
    expect(readQueue(ws).stop?.reason).toBe('quota');
    expect(h.startJob).not.toHaveBeenCalled();
  });

  it('does not end the failure pause of another account', async () => {
    await waiting(ws, 'a');
    await waiting(other, 'b');
    const state = { handled: new Set(), hold: new Map([[other, NOW.getTime() + 5 * 60_000]]), mfaTimers: new Map(), resumeNotes: new Map() };
    (globalThis as { __publishThrottle?: unknown }).__publishThrottle = state;
    await post();
    expect(startedWorkspaces()).toEqual([ws]);
    expect(state.hold.get(other)).toBe(NOW.getTime() + 5 * 60_000);
    expect(readQueue(other).entries).toHaveLength(1);
  });

  it('ends the failure pause of the resumed account itself', async () => {
    await waiting(ws, 'a');
    const state = { handled: new Set(), hold: new Map([[ws, NOW.getTime() + 5 * 60_000]]), mfaTimers: new Map(), resumeNotes: new Map() };
    (globalThis as { __publishThrottle?: unknown }).__publishThrottle = state;
    await post();
    expect(startedWorkspaces()).toEqual([ws]);
  });

  it('in shared scope starts only this account when another account\'s captcha stamped it, and leaves that stop', async () => {
    setLimit(ws, null, 'shared');
    await writeQueue(ws, { entries: [queueEntry(writeAd(ws, 'a'))], reserved: [], captchaHold: { since: '2026-12-13T10:00:00.000Z', source: other } });
    await writeQueue(other, { entries: [queueEntry(writeAd(other, 'b'))], reserved: [], stop: stopOf('captcha') });
    await post();
    expect(readQueue(other).stop?.reason).toBe('captcha');
    expect(readQueue(ws).captchaHold).toBeUndefined();
    expect(startedWorkspaces()).toEqual([ws]);
  });

  it('in account scope leaves the captcha stop of another account', async () => {
    await waiting(ws, 'a');
    await writeQueue(other, { entries: [queueEntry(writeAd(other, 'b'))], reserved: [], stop: stopOf('captcha') });
    await post();
    expect(readQueue(other).stop?.reason).toBe('captcha');
  });

  describe('which account', () => {
    it('lets a user name the own account', async () => {
      expect((await post({ workspace: 'u1' })).status).toBe(200);
      expect((await post({ workspace: ws })).status).toBe(200);
    });

    it('answers a user the same 403 for another account and for one that does not exist', async () => {
      const known = await post({ workspace: 'u2' });
      const unknown = await post({ workspace: 'nobody@example.com' });
      expect(known.status).toBe(403);
      expect(unknown.status).toBe(403);
      expect(await unknown.json()).toEqual(await known.json());
    });

    it('lets an admin resume the account of a user, by user id', async () => {
      h.user.value = { id: 'admin', role: 'admin', workspace: ws };
      await writeQueue(other, { entries: [queueEntry(writeAd(other, 'b'))], reserved: [], stop: stopOf('failed') });
      expect((await post({ workspace: 'u2' })).status).toBe(200);
      expect(readQueue(other).stop).toBeUndefined();
      expect(startedWorkspaces()).toEqual([other]);
    });

    it('answers an admin 404 for an unknown account or path', async () => {
      h.user.value = { id: 'admin', role: 'admin', workspace: ws };
      expect((await post({ workspace: 'nobody' })).status).toBe(404);
      expect((await post({ workspace: '/etc' })).status).toBe(404);
    });
  });
});
