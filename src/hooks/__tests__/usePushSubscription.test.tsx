import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  fakeSubscription,
  installFakeBrowser,
  installMemoryStorage,
  removeFakeBrowser,
  VAPID_BYTES,
  VAPID_KEY,
  type FakeBrowser,
} from '@/lib/pwa/__tests__/push-fakes';

const mocks = vi.hoisted(() => {
  class FakeApiError extends Error {
    constructor(public status: number, public detail: string) { super(detail); }
  }
  return { FakeApiError, get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn() };
});
vi.mock('@/lib/api/client', () => ({
  api: { get: mocks.get, post: mocks.post, patch: mocks.patch, delete: mocks.del },
  ApiError: mocks.FakeApiError,
}));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', role: 'admin' } }) }));

import { usePushSubscription, type PushSubscriptionApi } from '../usePushSubscription';
import { isPushOn, setPushOn } from '@/lib/pwa/push-device';
import { readBadgeSources, writeBadgeSources } from '@/lib/pwa/badge';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const MINE = 'https://push.example.test/mine';
const serverRecord = (endpoint: string) => ({
  endpoint,
  label: 'Mac · Chrome',
  origin: 'https://a',
  created_at: '2026-11-28T08:00:00Z',
  prefs: { action_required: true, review_pending: true, job_failed: true, job_completed: false, ad_expiring: true, new_message: true, messaging_lost: true, gui_update: true, others_alerts: false },
  quiet: { enabled: false, from: '22:00', to: '07:00', tz: 'Europe/Berlin' },
  badge: { messages: true, reviews: true, actions: true },
});

let root: Root;
let host: HTMLElement;
let push: PushSubscriptionApi;
let browser: FakeBrowser;
let serverList: ReturnType<typeof serverRecord>[];
let vapid: { publicKey: string | null; disabled: boolean; multiUser: boolean };

function Probe() {
  push = usePushSubscription();
  return null;
}

async function mount() {
  await act(async () => { root.render(<Probe />); });
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  installMemoryStorage();
  browser = installFakeBrowser(null);
  serverList = [];
  vapid = { publicKey: VAPID_KEY, disabled: false, multiUser: true };
  for (const fn of [mocks.get, mocks.post, mocks.patch, mocks.del]) fn.mockReset();
  mocks.get.mockImplementation(async (url: string) => (url === '/api/push/vapid-public' ? vapid : serverList));
  mocks.post.mockImplementation(async (_url: string, body: { endpoint: string }) => {
    serverList = [serverRecord(body.endpoint)];
    return serverList[0];
  });
  mocks.patch.mockResolvedValue({});
  mocks.del.mockResolvedValue({ removed: true });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  removeFakeBrowser();
});

describe('usePushSubscription', () => {
  it('starts off, ready, with the server answers', async () => {
    await mount();
    expect(push.ready).toBe(true);
    expect(push.state).toBe('off');
    expect(push.multiUser).toBe(true);
  });

  it('is insecure over plain HTTP and disabled when the server switched push off', async () => {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: false });
    await mount();
    expect(push.state).toBe('insecure');
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    vapid = { publicKey: null, disabled: true, multiUser: false };
    await mount();
    expect(push.state).toBe('disabled');
  });

  it('enable subscribes with the vapid key and posts the label', async () => {
    await mount();
    await act(async () => { await push.enable(); });
    expect(Array.from(browser.subscribe.mock.calls[0][0].applicationServerKey)).toEqual(Array.from(VAPID_BYTES));
    expect(mocks.post).toHaveBeenCalledWith('/api/push/subscriptions', expect.objectContaining({
      endpoint: 'https://push.example.test/new',
      keys: { p256dh: 'p256', auth: 'auth' },
      label: expect.any(String),
      tz: expect.any(String),
    }));
    expect(push.state).toBe('on');
    expect(isPushOn('u1')).toBe(true);
    expect(push.devices).toEqual([expect.objectContaining({ endpoint: 'https://push.example.test/new', current: true })]);
  });

  it('enable keeps this device\'s badge choice instead of resetting it to the defaults', async () => {
    const chosen = { messages: false, reviews: true, actions: false };
    writeBadgeSources(chosen);
    mocks.patch.mockImplementation(async (_url: string, body: { endpoint: string; badge: typeof chosen }) => {
      serverList = serverList.map((r) => (r.endpoint === body.endpoint ? { ...r, badge: body.badge } : r));
      return {};
    });
    await mount();
    await act(async () => { await push.enable(); });
    expect(mocks.patch).toHaveBeenCalledWith('/api/push/subscriptions', { endpoint: 'https://push.example.test/new', badge: chosen });
    expect(push.badge).toEqual(chosen);
    expect(readBadgeSources()).toEqual(chosen);
  });

  it('denied permission sets state denied', async () => {
    browser.permission = 'denied';
    await mount();
    expect(push.state).toBe('denied');
    browser.permission = 'default';
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await mount();
    browser.permission = 'denied';
    await act(async () => { await push.enable(); });
    expect(push.state).toBe('denied');
    expect(browser.subscribe).not.toHaveBeenCalled();
  });

  it('disable unsubscribes locally even when DELETE fails', async () => {
    const sub = fakeSubscription(MINE);
    browser.current = sub;
    serverList = [serverRecord(MINE)];
    setPushOn('u1', true);
    await mount();
    expect(push.state).toBe('on');
    mocks.del.mockRejectedValue(new Error('network down'));
    await act(async () => { await push.disable(); });
    expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
    expect(push.state).toBe('off');
    expect(isPushOn('u1')).toBe(false);
  });

  it('resubscribes when the server lost the endpoint', async () => {
    browser.current = fakeSubscription(MINE);
    serverList = [];
    setPushOn('u1', true);
    await mount();
    expect(mocks.post).toHaveBeenCalledWith('/api/push/subscriptions', expect.objectContaining({ endpoint: MINE }));
    expect(push.state).toBe('on');
  });

  it('resubscribes when the VAPID key changed', async () => {
    const stale = fakeSubscription(MINE, new Uint8Array([7, 7, 7]));
    browser.current = stale;
    serverList = [serverRecord(MINE)];
    setPushOn('u1', true);
    await mount();
    expect(stale.unsubscribe).toHaveBeenCalled();
    expect(browser.subscribe).toHaveBeenCalledTimes(1);
    expect(push.state).toBe('on');
  });

  it('setPref sends a PATCH for this device and reverts when it fails', async () => {
    browser.current = fakeSubscription(MINE);
    serverList = [serverRecord(MINE)];
    setPushOn('u1', true);
    await mount();
    await act(async () => { await push.setPref('job_completed', true); });
    expect(mocks.patch).toHaveBeenCalledWith('/api/push/subscriptions', { endpoint: MINE, prefs: { job_completed: true } });
    expect(push.prefs.job_completed).toBe(true);
    mocks.patch.mockRejectedValueOnce(new Error('nope'));
    await act(async () => { await push.setPref('job_failed', false).catch(() => {}); });
    expect(push.prefs.job_failed).toBe(true);
  });

  it('setQuotaWarn sends a PATCH for this device and reverts when it fails', async () => {
    browser.current = fakeSubscription(MINE);
    serverList = [serverRecord(MINE)];
    setPushOn('u1', true);
    await mount();
    await act(async () => { await push.setQuotaWarn({ enabled: true, percent: 90 }); });
    expect(mocks.patch).toHaveBeenCalledWith('/api/push/subscriptions', { endpoint: MINE, quota_warn: { enabled: true, percent: 90 } });
    expect(push.quotaWarn).toEqual({ enabled: true, percent: 90 });
    mocks.patch.mockRejectedValueOnce(new Error('nope'));
    await act(async () => { await push.setQuotaWarn({ enabled: false, percent: 100 }).catch(() => {}); });
    expect(push.quotaWarn).toEqual({ enabled: true, percent: 90 });
  });

  it('a 410 on the test push clears this device so it can be switched on again', async () => {
    const sub = fakeSubscription(MINE);
    browser.current = sub;
    serverList = [serverRecord(MINE)];
    setPushOn('u1', true);
    await mount();
    mocks.post.mockRejectedValueOnce(new mocks.FakeApiError(410, 'Dieses Gerät ist beim Push-Dienst nicht mehr registriert'));
    serverList = [];
    await act(async () => { await push.sendTest().catch(() => {}); });
    expect(sub.unsubscribe).toHaveBeenCalled();
    expect(push.state).toBe('off');
    expect(isPushOn('u1')).toBe(false);
  });
});
