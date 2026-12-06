import { vi } from 'vitest';

/** The test runtime may ship no usable localStorage: a plain in-memory one, installed per test. */
export function installMemoryStorage(): Storage {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  } as Storage;
  vi.stubGlobal('localStorage', storage);
  return storage;
}

/** jsdom has no PushManager: a hand-made browser side shared by the push tests. */
export const VAPID_KEY = 'AQID'; // bytes 1, 2, 3
export const VAPID_BYTES = new Uint8Array([1, 2, 3]);

export interface FakeSubscription {
  endpoint: string;
  options: { applicationServerKey: ArrayBuffer | null };
  unsubscribe: ReturnType<typeof vi.fn<() => Promise<boolean>>>;
  toJSON: () => { endpoint: string; keys: { p256dh: string; auth: string } };
}

export function fakeSubscription(endpoint: string, key: Uint8Array | null = VAPID_BYTES): FakeSubscription {
  return {
    endpoint,
    options: { applicationServerKey: key ? new Uint8Array(key).buffer : null },
    unsubscribe: vi.fn(async () => true),
    toJSON: () => ({ endpoint, keys: { p256dh: 'p256', auth: 'auth' } }),
  };
}

export interface FakeBrowser {
  current: FakeSubscription | null;
  subscribe: ReturnType<typeof vi.fn<(options: { applicationServerKey: Uint8Array }) => Promise<FakeSubscription>>>;
  permission: NotificationPermission;
  requestPermission: ReturnType<typeof vi.fn<() => Promise<NotificationPermission>>>;
}

/** Installs navigator.serviceWorker / PushManager / Notification stubs; `current` is what the browser holds. */
export function installFakeBrowser(initial: FakeSubscription | null = null): FakeBrowser {
  const browser: FakeBrowser = {
    current: initial,
    permission: 'granted',
    subscribe: vi.fn(async () => {
      // Like a browser: an existing live subscription is returned as it is.
      if (browser.current && browser.current.unsubscribe.mock.calls.length === 0) return browser.current;
      browser.current = fakeSubscription('https://push.example.test/new');
      return browser.current;
    }),
    requestPermission: vi.fn(async () => browser.permission),
  };
  const registration = {
    pushManager: {
      getSubscription: async () => browser.current,
      subscribe: (options: { applicationServerKey: Uint8Array }) => browser.subscribe(options),
    },
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { getRegistration: async () => registration },
  });
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', {
    get permission() { return browser.permission; },
    requestPermission: () => browser.requestPermission(),
  });
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
  return browser;
}

export function removeFakeBrowser(): void {
  Reflect.deleteProperty(navigator, 'serviceWorker');
  vi.unstubAllGlobals();
}
