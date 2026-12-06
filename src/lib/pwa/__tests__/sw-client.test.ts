import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';

const confirmLeave = vi.fn<() => Promise<boolean>>();
const reloadPage = vi.fn();
vi.mock('@/lib/navigation/leave-guard', () => ({ confirmLeave: () => confirmLeave() }));
vi.mock('@/lib/pwa/reload', () => ({ reloadPage: () => reloadPage() }));

import { isPwaSupported, registerServiceWorker, clearUserCaches } from '../sw-client';

type Listener = () => void;

function fakeWorker(state = 'installed', scriptUrl?: string) {
  const listeners: Record<string, Listener[]> = {};
  return {
    state,
    scriptURL: scriptUrl,
    postMessage: vi.fn(),
    addEventListener: (type: string, fn: Listener) => { (listeners[type] ??= []).push(fn); },
    fire: (type: string) => (listeners[type] ?? []).forEach((fn) => fn()),
  };
}

function fakeRegistration(opts: { waiting?: ReturnType<typeof fakeWorker> | null } = {}) {
  const listeners: Record<string, Listener[]> = {};
  return {
    waiting: opts.waiting ?? null,
    installing: null as ReturnType<typeof fakeWorker> | null,
    unregister: vi.fn(async () => true),
    update: vi.fn(async () => undefined),
    addEventListener: (type: string, fn: Listener) => { (listeners[type] ??= []).push(fn); },
    fire: (type: string) => (listeners[type] ?? []).forEach((fn) => fn()),
  };
}

let container: { listeners: Record<string, Listener[]>; controller: object | null; register: Mock<(...args: unknown[]) => unknown>; getRegistrations: Mock<() => Promise<unknown[]>> };
let cacheStore: Map<string, unknown>;

function setSecure(value: boolean) {
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value });
}

function stubConfig(body: unknown | Error) {
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (body instanceof Error) throw body;
    return { ok: true, json: async () => body };
  }));
}

beforeEach(() => {
  confirmLeave.mockReset().mockResolvedValue(true);
  reloadPage.mockReset();
  setSecure(true);
  container = {
    listeners: {},
    controller: {},
    register: vi.fn(),
    getRegistrations: vi.fn(async () => []),
  };
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      get controller() { return container.controller; },
      register: (...args: unknown[]) => container.register(...args),
      getRegistrations: () => container.getRegistrations(),
      addEventListener: (type: string, fn: Listener) => { (container.listeners[type] ??= []).push(fn); },
    },
  });
  cacheStore = new Map([['static-b1', {}], ['share-inbox', {}]]);
  vi.stubGlobal('caches', {
    keys: async () => [...cacheStore.keys()],
    delete: vi.fn(async (name: string) => cacheStore.delete(name)),
  });
  stubConfig({ disabled: false });
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'serviceWorker');
});

describe('isPwaSupported', () => {
  it('needs a secure context and serviceWorker support', () => {
    expect(isPwaSupported()).toBe(true);
    setSecure(false);
    expect(isPwaSupported()).toBe(false);
    setSecure(true);
    Reflect.deleteProperty(navigator, 'serviceWorker');
    expect(isPwaSupported()).toBe(false);
  });
});

describe('registerServiceWorker', () => {
  it('skips registration outside a secure context', async () => {
    setSecure(false);
    await expect(registerServiceWorker('abc', vi.fn())).resolves.toBeNull();
    expect(container.register).not.toHaveBeenCalled();
  });

  it('registers with the build query', async () => {
    container.register.mockResolvedValue(fakeRegistration());
    const reg = await registerServiceWorker('abc', vi.fn());
    expect(container.register).toHaveBeenCalledWith('/sw.js?build=abc', { scope: '/' });
    expect(reg).not.toBeNull();
  });

  it('calls onUpdateReady when a waiting worker exists', async () => {
    const waiting = fakeWorker();
    container.register.mockResolvedValue(fakeRegistration({ waiting }));
    const onUpdateReady = vi.fn();
    await registerServiceWorker('abc', onUpdateReady);
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
  });

  it('a page that was open while another window installed the new build hears about the waiting worker when it comes back into view', async () => {
    const reg = fakeRegistration();
    container.register.mockResolvedValue(reg);
    const onUpdateReady = vi.fn();
    await registerServiceWorker('abc', onUpdateReady);
    expect(onUpdateReady).not.toHaveBeenCalled(); // no updatefound ever reached this page
    reg.waiting = fakeWorker();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
    reg.waiting = null;
    window.dispatchEvent(new Event('focus'));
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
    reg.waiting = fakeWorker();
    window.dispatchEvent(new Event('focus'));
    expect(onUpdateReady).toHaveBeenCalledTimes(2); // the caller announces only once
  });

  it('calls onUpdateReady once an installing worker finishes while a controller exists', async () => {
    const reg = fakeRegistration();
    container.register.mockResolvedValue(reg);
    const onUpdateReady = vi.fn();
    await registerServiceWorker('abc', onUpdateReady);
    expect(onUpdateReady).not.toHaveBeenCalled();
    const next = fakeWorker('installing', '/sw.js?build=xyz');
    reg.installing = next;
    reg.fire('updatefound');
    next.state = 'installed';
    reg.waiting = next; // the browser moves an installed worker to waiting before the state event
    next.fire('statechange');
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
  });

  it('does not prompt for the very first install (no controller yet)', async () => {
    container.controller = null;
    const reg = fakeRegistration();
    container.register.mockResolvedValue(reg);
    const onUpdateReady = vi.fn();
    await registerServiceWorker('abc', onUpdateReady);
    const first = fakeWorker('installing');
    reg.installing = first;
    reg.fire('updatefound');
    first.state = 'installed';
    first.fire('statechange');
    expect(onUpdateReady).not.toHaveBeenCalled();
  });

  it('apply posts SKIP_WAITING and reloads once the new worker took control', async () => {
    const waiting = fakeWorker();
    container.register.mockResolvedValue(fakeRegistration({ waiting }));
    let apply: () => void = () => {};
    await registerServiceWorker('abc', (fn) => { apply = fn; });
    apply();
    await vi.waitFor(() => expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' }));
    expect(reloadPage).not.toHaveBeenCalled();
    container.listeners.controllerchange.forEach((fn) => fn());
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });

  it('apply reloads directly when another tab already took the update (nothing waits any more)', async () => {
    const waiting = fakeWorker('activated');
    container.register.mockResolvedValue(fakeRegistration({ waiting }));
    let apply: () => void = () => {};
    await registerServiceWorker('abc', (fn) => { apply = fn; });
    apply();
    await vi.waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1));
    expect(waiting.postMessage).not.toHaveBeenCalled();
  });

  it('apply asks the leave guard first and does nothing when the user keeps the page', async () => {
    const waiting = fakeWorker();
    container.register.mockResolvedValue(fakeRegistration({ waiting }));
    confirmLeave.mockResolvedValue(false);
    let apply: () => void = () => {};
    await registerServiceWorker('abc', (fn) => { apply = fn; });
    apply();
    await vi.waitFor(() => expect(confirmLeave).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(waiting.postMessage).not.toHaveBeenCalled();
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it('apply targets the current waiting worker, not the one the toast was created for (second deploy replaced it)', async () => {
    const stale = fakeWorker(); // still 'installed', but no longer what registration.waiting returns
    const reg = fakeRegistration({ waiting: stale });
    container.register.mockResolvedValue(reg);
    let apply: () => void = () => {};
    await registerServiceWorker('abc', (fn) => { apply = fn; });
    const fresh = fakeWorker();
    reg.waiting = fresh; // a newer deploy replaced the waiting worker while the toast sat open
    apply();
    await vi.waitFor(() => expect(fresh.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' }));
    expect(stale.postMessage).not.toHaveBeenCalled();
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it('does not announce a waiting worker of the same build (iOS loop: toast returned after every reload)', async () => {
    const waiting = fakeWorker('installed', '/sw.js?build=abc');
    const reg = fakeRegistration({ waiting });
    container.register.mockResolvedValue(reg);
    const onUpdateReady = vi.fn();
    await registerServiceWorker('abc', onUpdateReady);
    expect(onUpdateReady).not.toHaveBeenCalled();
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    expect(onUpdateReady).not.toHaveBeenCalled();
  });

  it('announces a waiting worker of a different build', async () => {
    const waiting = fakeWorker('installed', '/sw.js?build=xyz');
    container.register.mockResolvedValue(fakeRegistration({ waiting }));
    const onUpdateReady = vi.fn();
    await registerServiceWorker('abc', onUpdateReady);
    expect(onUpdateReady).toHaveBeenCalledTimes(1);
  });

  it('apply escalates: update check after 4 s, unregister + reload after 8 s when the worker never takes over', async () => {
    vi.useFakeTimers();
    try {
      const waiting = fakeWorker('installed', '/sw.js?build=xyz');
      const reg = fakeRegistration({ waiting });
      container.register.mockResolvedValue(reg);
      let apply: () => void = () => {};
      await registerServiceWorker('abc', (fn) => { apply = fn; });
      apply();
      await vi.waitFor(() => expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' }));
      expect(reg.update).not.toHaveBeenCalled();
      vi.advanceTimersByTime(4000);
      expect(reg.update).toHaveBeenCalledTimes(1);
      expect(reg.unregister).not.toHaveBeenCalled();
      expect(reloadPage).not.toHaveBeenCalled();
      vi.advanceTimersByTime(4000);
      await Promise.resolve();
      await Promise.resolve(); // unregister() resolves, .finally schedules the reload
      await Promise.resolve();
      expect(reg.unregister).toHaveBeenCalledTimes(1);
      expect(reloadPage).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('disabled config: no register, registrations unregistered, caches cleared', async () => {
    stubConfig({ disabled: true });
    const old = fakeRegistration();
    container.getRegistrations.mockResolvedValue([old]);
    await expect(registerServiceWorker('abc', vi.fn())).resolves.toBeNull();
    expect(container.register).not.toHaveBeenCalled();
    expect(old.unregister).toHaveBeenCalledTimes(1);
    expect([...cacheStore.keys()]).toEqual([]);
  });

  it('config fetch fails: registers normally (never blocks the app)', async () => {
    stubConfig(new Error('offline'));
    container.register.mockResolvedValue(fakeRegistration());
    await registerServiceWorker('abc', vi.fn());
    expect(container.register).toHaveBeenCalledTimes(1);
  });

  it('register resolving to nothing (blocked or stubbed worker API) returns null without throwing', async () => {
    container.register.mockResolvedValue(undefined);
    const onUpdateReady = vi.fn();
    await expect(registerServiceWorker('abc', onUpdateReady)).resolves.toBeNull();
    expect(onUpdateReady).not.toHaveBeenCalled();
  });

  it('a failing register resolves to null instead of throwing', async () => {
    container.register.mockRejectedValue(new Error('SecurityError'));
    await expect(registerServiceWorker('abc', vi.fn())).resolves.toBeNull();
  });
});

describe('clearUserCaches', () => {
  it('deletes the share-inbox cache and keeps the static cache', async () => {
    await clearUserCaches();
    expect([...cacheStore.keys()]).toEqual(['static-b1']);
  });

  it('is a no-op without the Cache API', async () => {
    vi.stubGlobal('caches', undefined);
    await expect(clearUserCaches()).resolves.toBeUndefined();
  });
});
