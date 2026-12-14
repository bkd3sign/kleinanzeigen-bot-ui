import { protectionOn } from './protection';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import type { QueueEntry, QueueStop } from '@/types/publish-throttle';

const h = vi.hoisted(() => ({ users: {} as Record<string, string> }));

vi.mock('@/lib/bot/jobs', () => ({ startJob: vi.fn(), recordSkippedJob: vi.fn(), jobs: new Map(), withUserLabel: (j: unknown) => j }));
vi.mock('@/lib/push/messages', () => ({ notifyCaptchaStop: vi.fn(), notifyPublishFailedStop: vi.fn(), notifyQuotaStop: vi.fn(), notifyQuotaResume: vi.fn() }));
vi.mock('../quota-brake', () => ({ refreshQuotaForRelease: vi.fn(async () => ({ freeQuota: null, quotaPercent: null, used: null, limit: null })) }));
vi.mock('@/lib/yaml/users', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadUsers: () => (Object.keys(h.users).length > 0 ? { users: Object.keys(h.users).map((id) => ({ id })) } : null),
  getUserWorkspace: (id: string) => h.users[id],
}));

import { liftAllCaptchaStops, pauseAllQueues, resumeAccount, resumeAccountAsAdmin } from '../runtime';
import { previewQueue } from '../preview';
import { readQueue, recordPublished, writeQueue } from '../store';

const NOW = new Date('2026-12-13T12:00:00.000Z');
let ws: string;
let other: string;

const entry = (file: string, enqueuedAt = '2026-12-13T09:00:00.000Z'): QueueEntry => ({
  file, kind: 'new', enqueuedAt, feesConfirmed: false, source: 'manual', inGeneralQuota: false, keepOld: false,
});
const stop = (reason: QueueStop['reason']): QueueStop => ({ reason, since: '2026-12-13T10:00:00.000Z' });
const HOLD = { since: '2026-12-13T10:00:00.000Z', source: 'elsewhere' };
const setLimit = (perWindow: number | null, scope: 'shared' | 'account') => {
  fs.writeFileSync(path.join(ws, 'config.yaml'), yaml.dump({ publish_limit: { enabled: true, per_window: perWindow, window_hours: 3, scope, resume_at_percent: 100 } }));
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'control-'));
  other = fs.mkdtempSync(path.join(os.tmpdir(), 'control-other-'));
  process.env.BOT_DIR = ws;
  protectionOn(ws);
  delete (globalThis as { __publishThrottle?: unknown }).__publishThrottle;
  h.users = { u1: ws, u2: other };
});
afterEach(() => {
  clearTimeout((globalThis as { __publishThrottle?: { timer?: NodeJS.Timeout } }).__publishThrottle?.timer);
  vi.useRealTimers();
  delete process.env.BOT_DIR;
  fs.rmSync(ws, { recursive: true, force: true });
  fs.rmSync(other, { recursive: true, force: true });
});

describe('resumeAccount', () => {
  it.each(['captcha', 'cancelled', 'failed'] as const)('lifts a %s stop and resets the failure counter', (reason) => {
    setLimit(null, 'account');
    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], stop: stop(reason), failures: 2 });
    resumeAccount(ws);
    expect(readQueue(ws).stop).toBeUndefined();
    expect(readQueue(ws).failures).toBeUndefined();
  });

  it('never lifts a quota stop', () => {
    setLimit(null, 'account');
    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], stop: stop('quota') });
    resumeAccount(ws);
    expect(readQueue(ws).stop?.reason).toBe('quota');
  });

  it('clears only its own captcha stop and hold; other accounts keep theirs', () => {
    setLimit(null, 'shared');
    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], captchaHold: HOLD });
    writeQueue(other, { entries: [entry('ads/b.yaml')], reserved: [], stop: stop('captcha') });
    resumeAccount(ws);
    expect(readQueue(ws).captchaHold).toBeUndefined();
    expect(readQueue(other).stop?.reason).toBe('captcha');

    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], stop: stop('captcha') });
    writeQueue(other, { entries: [entry('ads/b.yaml')], reserved: [], stop: stop('failed'), captchaHold: HOLD });
    resumeAccount(ws);
    expect(readQueue(other).stop?.reason).toBe('failed');
    expect(readQueue(other).captchaHold).toBeDefined();
  });

  it('leaves other accounts alone in account scope', () => {
    setLimit(null, 'account');
    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], stop: stop('captcha') });
    writeQueue(other, { entries: [entry('ads/b.yaml')], reserved: [], stop: stop('captcha') });
    resumeAccount(ws);
    expect(readQueue(other).stop?.reason).toBe('captcha');
  });
});

describe('pauseAllQueues', () => {
  it('sets the admin pause on every account, keeps an existing stop as it is and leaves the user\'s resume without effect on it', () => {
    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], stop: stop('captcha') });
    writeQueue(other, { entries: [entry('ads/b.yaml')], reserved: [] });
    expect(pauseAllQueues()).toBe(2);
    expect(readQueue(ws).stop?.reason).toBe('captcha');
    expect(readQueue(other).stop).toBeUndefined();
    expect(readQueue(ws).adminPaused).toBeDefined();
    expect(readQueue(other).adminPaused).toBeDefined();
    resumeAccount(ws);
    resumeAccount(other);
    expect(readQueue(ws).stop).toBeUndefined();
    expect(readQueue(ws).adminPaused).toBeDefined();
    expect(readQueue(other).adminPaused).toBeDefined();
  });

  it('also marks accounts with nothing queued, so their next publish waits', () => {
    expect(pauseAllQueues()).toBe(2);
    expect(readQueue(other).adminPaused).toBeDefined();
    expect(readQueue(other).stop).toBeUndefined();
  });

  it('previews the account as admin-paused and held', () => {
    writeQueue(other, { entries: [entry('ads/b.yaml')], reserved: [] });
    pauseAllQueues();
    expect(previewQueue(other)).toMatchObject({ waiting: 1, waitReason: 'cancelled', adminPaused: expect.any(Object) });
  });
});

describe('previewQueue', () => {
  it('is empty for an account without a queue', () => {
    expect(previewQueue(ws)).toEqual({ waiting: 0, entries: [] });
  });

  it('shows the planned start of the next batch without starting anything', () => {
    setLimit(5, 'account');
    recordPublished({ at: '2026-12-13T11:00:00.000Z', workspace: ws, count: 5 });
    writeQueue(ws, { entries: [entry('ads/a.yaml'), entry('ads/b.yaml', '2026-12-13T09:30:00.000Z')], reserved: [] });
    const preview = previewQueue(ws);
    expect(preview).toMatchObject({ waiting: 2, nextStartAt: '2026-12-13T14:00:00.000Z', waitReason: 'limit' });
    expect(preview.entries.map((e) => e.file)).toEqual(['ads/a.yaml', 'ads/b.yaml']);
    expect(preview.entries[0].startAt).toBe('2026-12-13T14:00:00.000Z');
    expect(preview.entries[1].startAt).toBeUndefined();
    expect(readQueue(ws).entries).toHaveLength(2);
  });

  it('reports a stop and its wait reason', () => {
    setLimit(null, 'account');
    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], stop: stop('cancelled') });
    expect(previewQueue(ws)).toMatchObject({ waiting: 1, waitReason: 'cancelled', stop: { reason: 'cancelled' } });
  });

  it('lists entries released now without a start time', () => {
    setLimit(null, 'account');
    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [] });
    const preview = previewQueue(ws);
    expect(preview.waitReason).toBeUndefined();
    expect(preview.entries).toEqual([{ file: 'ads/a.yaml' }]);
  });

  describe('failure pause', () => {
    const pauseUntil = (workspace: string, ms: number) => {
      (globalThis as { __publishThrottle?: unknown }).__publishThrottle = {
        handled: new Set(), hold: new Map([[workspace, ms]]), mfaTimers: new Map(), resumeNotes: new Map(),
      };
    };

    it('shows the end of a failure pause as the next start', () => {
      setLimit(null, 'account');
      writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [] });
      pauseUntil(ws, NOW.getTime() + 5 * 60_000);
      expect(previewQueue(ws)).toMatchObject({ waitReason: 'failed', nextStartAt: '2026-12-13T12:05:00.000Z' });
    });

    it('lets a shared captcha of another account win over the pause: held, no start time', () => {
      setLimit(null, 'shared');
      writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [] });
      writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], captchaHold: HOLD });
      pauseUntil(ws, NOW.getTime() + 5 * 60_000);
      const preview = previewQueue(ws);
      expect(preview.waitReason).toBe('captcha');
      expect(preview.nextStartAt).toBeUndefined();
      expect(preview.entries[0].startAt).toBeUndefined();
    });
  });
});

describe('the captcha hold in shared scope', () => {
  it('a resume starts only the resumed account; the account that hit the captcha stays held', () => {
    setLimit(null, 'shared');
    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], captchaHold: HOLD });
    writeQueue(other, { entries: [entry('ads/b.yaml')], reserved: [], stop: stop('captcha') });
    expect(previewQueue(ws)).toMatchObject({ waitReason: 'captcha', stop: { reason: 'captcha' } });
    resumeAccount(ws);
    const a = previewQueue(ws);
    expect(a.waitReason).toBeUndefined();
    expect(a.stop).toBeUndefined();
    const b = previewQueue(other);
    expect(b.waitReason).toBe('captcha');
    expect(b.stop?.reason).toBe('captcha');
  });

  it('resuming the account that hit the captcha does not release the stamped accounts', () => {
    setLimit(null, 'shared');
    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], captchaHold: HOLD });
    writeQueue(other, { entries: [entry('ads/b.yaml')], reserved: [], stop: stop('captcha') });
    resumeAccount(other);
    expect(previewQueue(other).waitReason).toBeUndefined();
    expect(previewQueue(ws).waitReason).toBe('captcha');
  });

  it('an account with a stamp shows a captcha stop in its preview', () => {
    setLimit(null, 'shared');
    writeQueue(ws, { entries: [], reserved: [], captchaHold: HOLD });
    expect(previewQueue(ws).stop).toEqual({ reason: 'captcha', since: HOLD.since });
  });

  it('a stamp does not hold in account scope', () => {
    setLimit(null, 'account');
    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], captchaHold: HOLD });
    expect(previewQueue(ws).waitReason).toBeUndefined();
  });

  it('admin resume lifts the captcha stop and hold of every account', () => {
    setLimit(null, 'shared');
    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], captchaHold: HOLD });
    writeQueue(other, { entries: [entry('ads/b.yaml')], reserved: [], stop: stop('captcha') });
    resumeAccountAsAdmin(ws);
    expect(readQueue(other).stop).toBeUndefined();
    expect(readQueue(ws).captchaHold).toBeUndefined();
  });

  it('admin resume-all lifts every captcha stop and hold', () => {
    setLimit(null, 'shared');
    writeQueue(ws, { entries: [entry('ads/a.yaml')], reserved: [], captchaHold: HOLD });
    writeQueue(other, { entries: [entry('ads/b.yaml')], reserved: [], stop: stop('captcha') });
    liftAllCaptchaStops();
    expect(readQueue(other).stop).toBeUndefined();
    expect(readQueue(ws).captchaHold).toBeUndefined();
  });
});
