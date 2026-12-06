import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fakeSubscription, installFakeBrowser, installMemoryStorage, removeFakeBrowser, VAPID_BYTES, VAPID_KEY, type FakeBrowser } from './push-fakes';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));
vi.mock('@/lib/api/client', () => ({ api: { get: mocks.get, post: mocks.post } }));

import {
  healPushSubscription,
  isPushOn,
  reconcileDeviceOwnership,
  setPushOn,
  unsubscribeThisDevice,
  urlBase64ToBytes,
  withTimeout,
} from '../push-device';

const MINE = 'https://push.example.test/mine';
const record = (endpoint: string) => ({ endpoint, label: 'x', origin: 'https://a', created_at: '2026-11-28T00:00:00Z' });

let browser: FakeBrowser;
let serverList: ReturnType<typeof record>[];

beforeEach(() => {
  installMemoryStorage();
  mocks.get.mockReset();
  mocks.post.mockReset();
  serverList = [];
  mocks.get.mockImplementation(async (url: string) => {
    if (url === '/api/push/vapid-public') return { publicKey: VAPID_KEY, disabled: false, multiUser: false };
    if (url === '/api/push/subscriptions') return serverList;
    throw new Error(`unexpected ${url}`);
  });
  mocks.post.mockResolvedValue({});
});

afterEach(() => {
  removeFakeBrowser();
  vi.useRealTimers();
});

describe('urlBase64ToBytes', () => {
  it('decodes unpadded base64url', () => {
    expect(Array.from(urlBase64ToBytes('AQID'))).toEqual([1, 2, 3]);
    expect(Array.from(urlBase64ToBytes('-_8'))).toEqual([251, 255]);
  });
});

describe('push-on flag is per user', () => {
  it('a second user never inherits it', () => {
    setPushOn('a', true);
    expect(isPushOn('a')).toBe(true);
    expect(isPushOn('b')).toBe(false);
    setPushOn('a', false);
    expect(isPushOn('a')).toBe(false);
  });
});

describe('reconcileDeviceOwnership', () => {
  it("user B logging in on A's device unsubscribes A's endpoint locally", async () => {
    const sub = fakeSubscription(MINE);
    browser = installFakeBrowser(sub);
    setPushOn('a', true);
    serverList = [record('https://push.example.test/other-device-of-b')];
    await reconcileDeviceOwnership('b');
    expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('keeps the subscription when it is in this user\'s list', async () => {
    const sub = fakeSubscription(MINE);
    browser = installFakeBrowser(sub);
    serverList = [record(MINE)];
    await reconcileDeviceOwnership('a');
    expect(sub.unsubscribe).not.toHaveBeenCalled();
  });

  it('keeps it while the flag for this user is on', async () => {
    const sub = fakeSubscription(MINE);
    browser = installFakeBrowser(sub);
    setPushOn('a', true);
    await reconcileDeviceOwnership('a');
    expect(sub.unsubscribe).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('leaves everything alone when the server cannot be asked', async () => {
    const sub = fakeSubscription(MINE);
    browser = installFakeBrowser(sub);
    mocks.get.mockRejectedValue(new Error('offline'));
    await reconcileDeviceOwnership('b');
    expect(sub.unsubscribe).not.toHaveBeenCalled();
  });
});

describe('healPushSubscription', () => {
  it('does nothing while push is off for this user', async () => {
    browser = installFakeBrowser(null);
    await healPushSubscription('a');
    expect(browser.subscribe).not.toHaveBeenCalled();
  });

  it('resubscribes when the server lost the endpoint', async () => {
    browser = installFakeBrowser(fakeSubscription(MINE));
    setPushOn('a', true);
    serverList = [];
    await healPushSubscription('a');
    expect(mocks.post).toHaveBeenCalledWith('/api/push/subscriptions', expect.objectContaining({ endpoint: MINE }));
  });

  it('resubscribes when the VAPID key changed', async () => {
    const stale = fakeSubscription(MINE, new Uint8Array([9, 9, 9]));
    browser = installFakeBrowser(stale);
    setPushOn('a', true);
    serverList = [record(MINE)];
    await healPushSubscription('a');
    expect(stale.unsubscribe).toHaveBeenCalled();
    expect(browser.subscribe).toHaveBeenCalledTimes(1);
    expect(Array.from(browser.subscribe.mock.calls[0][0].applicationServerKey)).toEqual(Array.from(VAPID_BYTES));
    expect(mocks.post).toHaveBeenCalledWith('/api/push/subscriptions', expect.objectContaining({ endpoint: 'https://push.example.test/new' }));
  });

  it('resubscribes when the browser lost its subscription', async () => {
    browser = installFakeBrowser(null);
    setPushOn('a', true);
    await healPushSubscription('a');
    expect(browser.subscribe).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledTimes(1);
  });

  it('changes nothing when subscription, server record and key all match', async () => {
    browser = installFakeBrowser(fakeSubscription(MINE));
    setPushOn('a', true);
    serverList = [record(MINE)];
    await healPushSubscription('a');
    expect(browser.subscribe).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it('does not ask for a permission that is not granted', async () => {
    browser = installFakeBrowser(null);
    browser.permission = 'denied';
    setPushOn('a', true);
    await healPushSubscription('a');
    expect(browser.subscribe).not.toHaveBeenCalled();
  });
});

describe('unsubscribeThisDevice (logout step)', () => {
  it('deletes the server record with the token, then unsubscribes locally', async () => {
    const sub = fakeSubscription(MINE);
    browser = installFakeBrowser(sub);
    localStorage.setItem('token', 'tkn');
    const order: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async () => { order.push('delete'); return { ok: true }; }));
    sub.unsubscribe.mockImplementation(async () => { order.push('unsubscribe'); return true; });
    await unsubscribeThisDevice(3000);
    expect(order).toEqual(['delete', 'unsubscribe']);
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe('/api/push/subscriptions');
    expect(init).toMatchObject({ method: 'DELETE', headers: expect.objectContaining({ Authorization: 'Bearer tkn' }) });
    expect(JSON.parse(String(init?.body))).toEqual({ endpoint: MINE });
  });

  it('is silent without a subscription', async () => {
    browser = installFakeBrowser(null);
    vi.stubGlobal('fetch', vi.fn());
    await unsubscribeThisDevice(3000);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('gives up on a hanging DELETE after the timeout and still unsubscribes', async () => {
    vi.useFakeTimers();
    const sub = fakeSubscription(MINE);
    browser = installFakeBrowser(sub);
    localStorage.setItem('token', 'tkn');
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
    const done = unsubscribeThisDevice(3000);
    await vi.advanceTimersByTimeAsync(3000);
    await done;
    expect(sub.unsubscribe).toHaveBeenCalledTimes(1);
  });
});

describe('withTimeout', () => {
  it('resolves undefined after the limit and swallows rejections', async () => {
    vi.useFakeTimers();
    const slow = withTimeout(new Promise<string>(() => {}), 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await slow).toBeUndefined();
    expect(await withTimeout(Promise.reject(new Error('x')), 1000)).toBeUndefined();
    expect(await withTimeout(Promise.resolve('ok'), 1000)).toBe('ok');
  });
});
