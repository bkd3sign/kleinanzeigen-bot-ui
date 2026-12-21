// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import 'fake-indexeddb/auto';
import { MAX_AD_IMAGES } from '@/lib/images/formats';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { DRAFT_DB, DRAFT_DB_VERSION, DRAFT_STORE, deleteDraft, listDrafts, saveDraft, type DraftInput } from '@/lib/pwa/draft-store';

const ORIGIN = 'https://app.test';
const read = (name: string) => readFileSync(path.join(process.cwd(), 'public', 'pwa', name), 'utf8');

interface FakeResponse { url: string; ok: boolean; body: string; redirected: boolean; text: () => Promise<string>; clone: () => FakeResponse }
const response = (url: string, body = 'ok', ok = true): FakeResponse => {
  const r: FakeResponse = { url, ok, body, redirected: false, text: async () => body, clone: () => ({ ...r }) };
  return r;
};
const keyOf = (input: unknown): string => new URL(typeof input === 'string' ? input : (input as { url: string }).url, ORIGIN).href;

interface Harness {
  handlers: Record<string, ((event: unknown) => void)[]>;
  store: Map<string, Map<string, FakeResponse>>;
  fetch: ReturnType<typeof vi.fn>;
  self: Record<string, unknown>;
  waitUntilPromises: Promise<unknown>[];
  dispatch: (type: string, event?: Record<string, unknown>) => unknown;
  request: (url: string, init?: { method?: string; mode?: string }) => { respondWith: ReturnType<typeof vi.fn>; promise: () => Promise<unknown> };
}

type FetchImpl = (req: unknown, init?: { method?: string; headers?: Record<string, string>; body?: unknown }) => Promise<unknown>;

function load(file: string, opts: { search?: string; fetchImpl?: FetchImpl; seedCaches?: string[]; idb?: unknown; notification?: string } = {}): Harness {
  const handlers: Harness['handlers'] = {};
  const store = new Map<string, Map<string, FakeResponse>>();
  for (const name of opts.seedCaches ?? []) store.set(name, new Map());
  const cacheApi = (map: Map<string, FakeResponse>) => ({
    match: async (req: unknown) => map.get(keyOf(req)),
    put: async (req: unknown, res: FakeResponse) => { map.set(keyOf(req), res); },
    keys: async () => [...map.keys()].map((url) => ({ url })),
    delete: async (req: unknown) => map.delete(keyOf(req)),
    add: async (req: unknown) => {
      const res = (await fetchFn(req)) as FakeResponse;
      if (!res.ok) throw new TypeError('bad response');
      map.set(keyOf(req), res);
    },
  });
  const fetchFn = vi.fn(opts.fetchImpl ?? (async (req: unknown) => response(keyOf(req))));
  const caches = {
    open: async (name: string) => {
      if (!store.has(name)) store.set(name, new Map());
      return cacheApi(store.get(name)!);
    },
    keys: async () => [...store.keys()],
    delete: vi.fn(async (name: string) => store.delete(name)),
    match: async (req: unknown) => {
      for (const map of store.values()) { const hit = map.get(keyOf(req)); if (hit) return hit; }
      return undefined;
    },
  };
  const matchAll = vi.fn(async () => [] as unknown[]);
  const self: Record<string, unknown> = {
    addEventListener: (type: string, fn: (event: unknown) => void) => { (handlers[type] ??= []).push(fn); },
    location: { href: `${ORIGIN}/sw.js${opts.search ?? '?build=b2'}`, search: opts.search ?? '?build=b2', origin: ORIGIN },
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => undefined), matchAll, openWindow: vi.fn(async () => undefined) },
    registration: {
      unregister: vi.fn(async () => true),
      showNotification: vi.fn(async () => undefined),
      pushManager: { subscribe: vi.fn() },
    },
    navigator: { setAppBadge: vi.fn(async () => undefined), clearAppBadge: vi.fn(async () => undefined) },
    ...(opts.notification ? { Notification: { permission: opts.notification } } : {}),
  };
  const waitUntilPromises: Promise<unknown>[] = [];
  vm.runInNewContext(read(file), { self, caches, fetch: fetchFn, URL, URLSearchParams, Promise, console, atob, Response, Date, Math, indexedDB: opts.idb }, { filename: file });
  return {
    handlers, store, fetch: fetchFn, self, waitUntilPromises,
    dispatch(type, event = {}) {
      const ev = { waitUntil: (p: Promise<unknown>) => { waitUntilPromises.push(p); }, ...event };
      for (const fn of handlers[type] ?? []) fn(ev);
      return ev;
    },
    request(url, init = {}) {
      const respondWith = vi.fn();
      this.dispatch('fetch', { request: { url: new URL(url, ORIGIN).href, method: init.method ?? 'GET', mode: init.mode ?? 'no-cors' }, respondWith });
      return { respondWith, promise: async () => respondWith.mock.calls[0][0] as Promise<unknown> };
    },
  };
}

const HASHED = '/_next/static/chunks/app-1a2b3c4d5e6f7a8b.js';

describe('sw-main.js', () => {
  it('caches hashed static assets cache-first', async () => {
    const h = load('sw-main.js');
    const first = h.request(HASHED);
    await first.promise();
    const second = h.request(HASHED);
    const res = (await second.promise()) as FakeResponse;
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(res.url).toBe(`${ORIGIN}${HASHED}`);
    expect(h.store.has('static-b2')).toBe(true);
  });

  it('caches fonts and images under /_next/static/media cache-first', async () => {
    const h = load('sw-main.js');
    await h.request('/_next/static/media/font.woff2').promise();
    await h.request('/_next/static/media/font.woff2').promise();
    expect(h.fetch).toHaveBeenCalledTimes(1);
  });

  it('caches production css named only by its hash', async () => {
    const h = load('sw-main.js');
    await h.request('/_next/static/css/4f3c9a1b2c3d4e5f.css').promise();
    await h.request('/_next/static/css/4f3c9a1b2c3d4e5f.css').promise();
    expect(h.fetch).toHaveBeenCalledTimes(1);
    expect(h.request('/_next/static/css/app/layout.css').respondWith).not.toHaveBeenCalled();
  });

  it('leaves unhashed (dev) chunks to the network', () => {
    const h = load('sw-main.js');
    for (const url of ['/_next/static/chunks/main-app.js', '/_next/static/chunks/app/layout.js', '/_next/static/chunks/app/page.js?v=17']) {
      expect(h.request(url).respondWith).not.toHaveBeenCalled();
    }
  });

  it('does not cache a failed response of a hashed asset', async () => {
    const h = load('sw-main.js', { fetchImpl: async (req) => response(keyOf(req), 'nope', false) });
    await h.request(HASHED).promise();
    await h.request(HASHED).promise();
    expect(h.fetch).toHaveBeenCalledTimes(2);
  });

  it('never intercepts api, bot-browser, non-GET, cross-origin', () => {
    const h = load('sw-main.js');
    expect(h.request('/api/ads').respondWith).not.toHaveBeenCalled();
    expect(h.request('/api/ads', { mode: 'navigate' }).respondWith).not.toHaveBeenCalled();
    expect(h.request('/bot-browser/vnc.html', { mode: 'navigate' }).respondWith).not.toHaveBeenCalled();
    expect(h.request('/ads', { method: 'POST', mode: 'navigate' }).respondWith).not.toHaveBeenCalled();
    expect(h.request('https://example.com/a.js').respondWith).not.toHaveBeenCalled();
    expect(h.request('https://example.com/_next/static/chunks/app-1a2b3c4d5e6f7a8b.js').respondWith).not.toHaveBeenCalled();
  });

  it('never caches or intercepts the stored-data views and their revisions', async () => {
    const h = load('sw-main.js', { fetchImpl: async (req) => response(keyOf(req), '{}') });
    for (const url of ['/api/data/reputation/series?range=90d', '/api/data/ad-stats/daily', '/api/data/revisions']) {
      expect(h.request(url).respondWith).not.toHaveBeenCalled();
      expect(h.request(url, { mode: 'navigate' }).respondWith).not.toHaveBeenCalled();
    }
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('navigation falls back to the offline page when the network fails', async () => {
    const offline = response(`${ORIGIN}/offline.html`, 'offline');
    let down = false;
    const h = load('sw-main.js', { fetchImpl: async (req) => { if (down) throw new TypeError('Failed to fetch'); return response(keyOf(req)); } });
    h.dispatch('install');
    await Promise.all(h.waitUntilPromises);
    h.store.get('static-b2')!.set(`${ORIGIN}/offline.html`, offline);
    down = true;
    const nav = h.request('/ads', { mode: 'navigate' });
    expect(nav.respondWith).toHaveBeenCalledTimes(1);
    expect(await nav.promise()).toBe(offline);
  });

  it('serves the network answer for a navigation while online', async () => {
    const h = load('sw-main.js');
    const res = (await h.request('/ads', { mode: 'navigate' }).promise()) as FakeResponse;
    expect(res.url).toBe(`${ORIGIN}/ads`);
  });

  it('install precaches the offline page and survives a missing icon', async () => {
    const h = load('sw-main.js', {
      fetchImpl: async (req) => (keyOf(req).includes('/icons/') ? response(keyOf(req), 'gone', false) : response(keyOf(req))),
    });
    h.dispatch('install');
    await expect(Promise.all(h.waitUntilPromises)).resolves.toBeDefined();
    expect(h.store.get('static-b2')!.has(`${ORIGIN}/offline.html`)).toBe(true);
    expect(h.self.skipWaiting).not.toHaveBeenCalled();
  });

  it('activate deletes caches of other builds and keeps share-inbox', async () => {
    const h = load('sw-main.js', { seedCaches: ['static-b1', 'static-b2', 'share-inbox'] });
    h.dispatch('activate');
    await Promise.all(h.waitUntilPromises);
    expect([...h.store.keys()].sort()).toEqual(['share-inbox', 'static-b2']);
    expect((h.self.clients as { claim: () => void }).claim).toHaveBeenCalled();
  });

  it('waits for SKIP_WAITING', () => {
    const h = load('sw-main.js');
    h.dispatch('install');
    expect(h.self.skipWaiting).not.toHaveBeenCalled();
    h.dispatch('message', { data: { type: 'SOMETHING_ELSE' } });
    expect(h.self.skipWaiting).not.toHaveBeenCalled();
    h.dispatch('message', { data: { type: 'SKIP_WAITING' } });
    expect(h.self.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it('never contains the kill-switch vocabulary the smoke check looks for', () => {
    expect(read('sw-main.js')).not.toContain('unregister');
    expect(read('sw-main.js')).toContain('static-');
  });
});

describe('sw-main.js navigation preload', () => {
  it('activate enables navigation preload when the browser has it', async () => {
    const h = load('sw-main.js');
    const enable = vi.fn(async () => undefined);
    (h.self.registration as Record<string, unknown>).navigationPreload = { enable };
    h.dispatch('activate');
    await Promise.all(h.waitUntilPromises);
    expect(enable).toHaveBeenCalledTimes(1);
  });

  it('activate works without navigation preload support', async () => {
    const h = load('sw-main.js');
    h.dispatch('activate');
    await expect(Promise.all(h.waitUntilPromises)).resolves.toBeDefined();
  });

  it('a navigation uses the preloaded response and does not fetch again', async () => {
    const h = load('sw-main.js');
    const preloaded = response(`${ORIGIN}/ads`, 'preloaded');
    const respondWith = vi.fn();
    h.dispatch('fetch', { request: { url: `${ORIGIN}/ads`, method: 'GET', mode: 'navigate' }, respondWith, preloadResponse: Promise.resolve(preloaded) });
    expect(await respondWith.mock.calls[0][0]).toBe(preloaded);
    expect(h.fetch).not.toHaveBeenCalled();
  });

  it('a failed preload falls back to the offline page', async () => {
    const offline = response(`${ORIGIN}/offline.html`, 'offline');
    const h = load('sw-main.js', { seedCaches: ['static-b2'] });
    h.store.get('static-b2')!.set(`${ORIGIN}/offline.html`, offline);
    const respondWith = vi.fn();
    h.dispatch('fetch', { request: { url: `${ORIGIN}/ads`, method: 'GET', mode: 'navigate' }, respondWith, preloadResponse: Promise.reject(new TypeError('Failed to fetch')) });
    expect(await respondWith.mock.calls[0][0]).toBe(offline);
  });

  it('api requests never go through respondWith, navigations included', () => {
    const h = load('sw-main.js');
    for (const mode of ['navigate', 'cors', 'same-origin']) {
      expect(h.request('/api/messages/conversations', { mode }).respondWith).not.toHaveBeenCalled();
    }
  });
});

describe('sw-kill.js', () => {
  it('clears all caches, unregisters and reloads clients', async () => {
    const h = load('sw-kill.js', { seedCaches: ['static-b1', 'share-inbox'] });
    const navigate = vi.fn(async () => undefined);
    (h.self.clients as { matchAll: ReturnType<typeof vi.fn> }).matchAll.mockResolvedValue([{ url: `${ORIGIN}/ads`, navigate }]);
    h.dispatch('install');
    expect(h.self.skipWaiting).toHaveBeenCalledTimes(1);
    h.dispatch('activate');
    await Promise.all(h.waitUntilPromises);
    expect([...h.store.keys()]).toEqual([]);
    expect((h.self.registration as { unregister: () => void }).unregister).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/ads`);
  });

  it('does not intercept any request', () => {
    const h = load('sw-kill.js');
    expect(h.request('/ads', { mode: 'navigate' }).respondWith).not.toHaveBeenCalled();
    expect(h.handlers.fetch).toBeUndefined();
  });
});

describe('sw-main.js push', () => {
  const payload = (n: Record<string, unknown>) => ({ data: { json: () => ({ web_push: 8030, notification: n, type: 'job_failed' }) } });
  const reg = (h: Harness) => h.self.registration as { showNotification: ReturnType<typeof vi.fn>; pushManager: { subscribe: ReturnType<typeof vi.fn> } };
  const nav = (h: Harness) => h.self.navigator as { setAppBadge: ReturnType<typeof vi.fn>; clearAppBadge: ReturnType<typeof vi.fn> };
  const clients = (h: Harness) => h.self.clients as { matchAll: ReturnType<typeof vi.fn>; openWindow: ReturnType<typeof vi.fn> };

  it('push with declarative payload shows title/body/tag', async () => {
    const h = load('sw-main.js');
    h.dispatch('push', payload({ title: 'Anzeige fehlgeschlagen', body: 'Details in der App', tag: 'job-1', navigate: `${ORIGIN}/jobs` }));
    await Promise.all(h.waitUntilPromises);
    expect(reg(h).showNotification).toHaveBeenCalledTimes(1);
    const [title, options] = reg(h).showNotification.mock.calls[0];
    expect(title).toBe('Anzeige fehlgeschlagen');
    expect(options).toMatchObject({ body: 'Details in der App', tag: 'job-1', data: { navigate: `${ORIGIN}/jobs` } });
  });

  it('push without usable payload shows nothing and does not throw', async () => {
    const h = load('sw-main.js');
    h.dispatch('push', { data: { json: () => { throw new SyntaxError('bad'); } } });
    h.dispatch('push', {});
    await Promise.all(h.waitUntilPromises);
    expect(reg(h).showNotification).not.toHaveBeenCalled();
  });

  it('notifications carry the monochrome status-bar badge', async () => {
    const h = load('sw-main.js');
    h.dispatch('push', payload({ title: 't', body: 'b', tag: 'x', navigate: `${ORIGIN}/` }));
    await Promise.all(h.waitUntilPromises);
    expect(reg(h).showNotification.mock.calls[0][1]).toMatchObject({ badge: '/icons/badge-72.png' });
  });

  it('push passes at most two actions as buttons', async () => {
    const h = load('sw-main.js');
    const actions = [1, 2, 3].map((i) => ({ action: `a${i}`, title: `T${i}`, navigate: `${ORIGIN}/x${i}` }));
    h.dispatch('push', payload({ title: 't', body: 'b', tag: 'x', navigate: `${ORIGIN}/`, actions }));
    await Promise.all(h.waitUntilPromises);
    const options = reg(h).showNotification.mock.calls[0][1] as { actions: { action: string }[] };
    expect(options.actions.map((a) => a.action)).toEqual(['a1', 'a2']);
  });

  it('app_badge calls setAppBadge', async () => {
    const h = load('sw-main.js');
    h.dispatch('push', payload({ title: 't', body: 'b', tag: 'x', navigate: `${ORIGIN}/`, app_badge: '3' }));
    await Promise.all(h.waitUntilPromises);
    expect(nav(h).setAppBadge).toHaveBeenCalledWith(3);
    h.dispatch('push', payload({ title: 't', body: 'b', tag: 'x', navigate: `${ORIGIN}/`, app_badge: '0' }));
    await Promise.all(h.waitUntilPromises);
    expect(nav(h).clearAppBadge).toHaveBeenCalledTimes(1);
  });

  it('no app_badge leaves the badge alone', async () => {
    const h = load('sw-main.js');
    h.dispatch('push', payload({ title: 't', body: 'b', tag: 'x', navigate: `${ORIGIN}/` }));
    await Promise.all(h.waitUntilPromises);
    expect(nav(h).setAppBadge).not.toHaveBeenCalled();
    expect(nav(h).clearAppBadge).not.toHaveBeenCalled();
  });

  it('notificationclick focuses existing client and navigates to notification.navigate', async () => {
    const h = load('sw-main.js');
    const focus = vi.fn(async () => undefined);
    const navigate = vi.fn(async () => undefined);
    clients(h).matchAll.mockResolvedValue([{ url: `${ORIGIN}/ads`, focus, navigate }]);
    const close = vi.fn();
    h.dispatch('notificationclick', { notification: { close, data: { navigate: `${ORIGIN}/jobs`, actions: [] } }, action: '' });
    await Promise.all(h.waitUntilPromises);
    expect(close).toHaveBeenCalled();
    expect(focus).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/jobs`);
    expect(clients(h).openWindow).not.toHaveBeenCalled();
  });

  it('notificationclick opens a window when no client exists', async () => {
    const h = load('sw-main.js');
    h.dispatch('notificationclick', { notification: { close: vi.fn(), data: { navigate: `${ORIGIN}/jobs` } }, action: '' });
    await Promise.all(h.waitUntilPromises);
    expect(clients(h).openWindow).toHaveBeenCalledWith(`${ORIGIN}/jobs`);
  });

  it('notificationclick with action opens the action url', async () => {
    const h = load('sw-main.js');
    const navigate = vi.fn(async () => undefined);
    clients(h).matchAll.mockResolvedValue([{ url: `${ORIGIN}/`, focus: vi.fn(async () => undefined), navigate }]);
    const data = { navigate: `${ORIGIN}/jobs`, actions: [{ action: 'open-ads', title: 'Anzeigen', navigate: `${ORIGIN}/ads` }] };
    h.dispatch('notificationclick', { notification: { close: vi.fn(), data }, action: 'open-ads' });
    await Promise.all(h.waitUntilPromises);
    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/ads`);
  });

  it('notificationclick never navigates to a foreign origin', async () => {
    const h = load('sw-main.js');
    h.dispatch('notificationclick', { notification: { close: vi.fn(), data: { navigate: 'https://evil.test/x' } }, action: '' });
    await Promise.all(h.waitUntilPromises);
    expect(clients(h).openWindow).toHaveBeenCalledWith(`${ORIGIN}/`);
  });

  describe('pushsubscriptionchange', () => {
    const json = (body: unknown, ok = true) => ({ ok, json: async () => body });
    const OLD = { endpoint: 'https://push.test/old', options: { applicationServerKey: new Uint8Array([1, 2, 3]) } };

    it('resubscribes and posts the new endpoint', async () => {
      const calls: { url: string; method: string; auth: string | null; body?: string }[] = [];
      const h = load('sw-main.js');
      h.fetch.mockImplementation(async (input: unknown, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
        const url = String(input);
        calls.push({ url, method: init?.method ?? 'GET', auth: init?.headers?.Authorization ?? null, body: init?.body });
        if (url === '/api/auth/refresh') return json({ token: 'T1' });
        if (url === '/api/push/subscriptions' && !init?.method) return json([{ endpoint: OLD.endpoint, label: 'iPhone von Max' }]);
        return json({});
      });
      reg(h).pushManager.subscribe.mockResolvedValue({
        toJSON: () => ({ endpoint: 'https://push.test/new', keys: { p256dh: 'p', auth: 'a' } }),
      });
      h.dispatch('pushsubscriptionchange', { oldSubscription: OLD });
      await Promise.all(h.waitUntilPromises);

      expect(reg(h).pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: OLD.options.applicationServerKey });
      const post = calls.find((c) => c.method === 'POST' && c.url === '/api/push/subscriptions')!;
      expect(JSON.parse(post.body!)).toMatchObject({ endpoint: 'https://push.test/new', keys: { p256dh: 'p', auth: 'a' }, label: 'iPhone von Max', replaces: OLD.endpoint });
      // The server moves the settings over and removes the old record: the worker sends no DELETE of its own.
      expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
      // refresh first, then every API call carries the Bearer token (no cookie-only calls)
      expect(calls[0].url).toBe('/api/auth/refresh');
      for (const c of calls.slice(1)) expect(c.auth).toBe('Bearer T1');
    });

    it('falls back to the server VAPID key and the label "Gerät"', async () => {
      const h = load('sw-main.js');
      h.fetch.mockImplementation(async (input: unknown, init?: { method?: string }) => {
        const url = String(input);
        if (url === '/api/auth/refresh') return json({ token: 'T1' });
        if (url === '/api/push/vapid-public') return json({ publicKey: 'AQID', disabled: false });
        if (url === '/api/push/subscriptions' && !init?.method) return json([], true);
        return json({});
      });
      reg(h).pushManager.subscribe.mockResolvedValue({ toJSON: () => ({ endpoint: 'https://push.test/new', keys: { p256dh: 'p', auth: 'a' } }) });
      h.dispatch('pushsubscriptionchange', { oldSubscription: { endpoint: OLD.endpoint } });
      await Promise.all(h.waitUntilPromises);
      const arg = reg(h).pushManager.subscribe.mock.calls[0][0] as { applicationServerKey: Uint8Array };
      expect([...arg.applicationServerKey]).toEqual([1, 2, 3]);
      const post = h.fetch.mock.calls.find((c) => (c[1] as { method?: string } | undefined)?.method === 'POST' && String(c[0]) === '/api/push/subscriptions')!;
      expect(JSON.parse((post[1] as { body: string }).body).label).toBe('Gerät');
    });

    it('stops without subscribing when the refresh fails', async () => {
      const h = load('sw-main.js');
      h.fetch.mockImplementation(async () => json({}, false));
      h.dispatch('pushsubscriptionchange', { oldSubscription: OLD });
      await Promise.all(h.waitUntilPromises);
      expect(reg(h).pushManager.subscribe).not.toHaveBeenCalled();
      expect(h.fetch).toHaveBeenCalledTimes(1);
    });
  });
});

interface ShareRequest { url: string; method: string; mode: string; formData: () => Promise<FormData> }

describe('sw-main.js share target', () => {
  const share = (fields: Record<string, string | Blob>, files: { name: string; type: string; body: string }[] = []): ShareRequest => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    for (const f of files) form.append('images', new File([f.body], f.name, { type: f.type }));
    return { url: `${ORIGIN}/share-target`, method: 'POST', mode: 'navigate', formData: async () => form };
  };
  const post = async (h: Harness, request: ShareRequest) => {
    const respondWith = vi.fn();
    h.dispatch('fetch', { request, respondWith });
    return (await respondWith.mock.calls[0][0]) as Response;
  };
  const inbox = (h: Harness) => h.store.get('share-inbox') ?? new Map<string, FakeResponse>();
  const entry = (h: Harness, key: string) => inbox(h).get(`${ORIGIN}${key}`) as unknown as Response;

  it('share-target stores files and redirects 303', async () => {
    const h = load('sw-main.js');
    const res = await post(h, share({}, [{ name: 'a.jpg', type: 'image/jpeg', body: 'AAA' }, { name: 'b.heic', type: 'image/heic', body: 'BB' }]));
    expect(res.status).toBe(303);
    const location = new URL(res.headers.get('location')!);
    expect(location.pathname).toBe('/ads/new');
    const id = location.searchParams.get('shared')!;
    expect(id).toBeTruthy();
    const first = entry(h, `/share-inbox/${id}/0`);
    expect(await first.text()).toBe('AAA');
    expect(first.headers.get('content-type')).toBe('image/jpeg');
    expect(Number(first.headers.get('x-created-at'))).toBeGreaterThan(0);
    expect(decodeURIComponent(first.headers.get('x-file-name')!)).toBe('a.jpg');
    expect(await entry(h, `/share-inbox/${id}/1`).text()).toBe('BB');
  });

  it('share-target stores title/text/url as meta', async () => {
    const h = load('sw-main.js');
    const res = await post(h, share({ title: 'Fahrrad', text: 'Fast neu', url: 'https://example.com/x' }));
    const id = new URL(res.headers.get('location')!).searchParams.get('shared')!;
    const meta = JSON.parse(await entry(h, `/share-inbox/${id}/meta`).text());
    expect(meta).toEqual({ title: 'Fahrrad', text: 'Fast neu', url: 'https://example.com/x' });
  });

  it('text-only share (multipart POST without images parts) is accepted and redirects', async () => {
    const h = load('sw-main.js');
    const res = await post(h, share({ text: 'nur Text' }));
    expect(res.status).toBe(303);
    const id = new URL(res.headers.get('location')!).searchParams.get('shared')!;
    expect([...inbox(h).keys()]).toEqual([`${ORIGIN}/share-inbox/${id}/meta`]);
  });

  it('expired inbox entries are purged on a new share and on activate', async () => {
    const h = load('sw-main.js');
    const old = new Response('x', { headers: { 'x-created-at': String(Date.now() - 31 * 60 * 1000) } });
    const fresh = new Response('y', { headers: { 'x-created-at': String(Date.now() - 60 * 1000) } });
    h.store.set('share-inbox', new Map([
      [`${ORIGIN}/share-inbox/old/0`, old as unknown as FakeResponse],
      [`${ORIGIN}/share-inbox/fresh/0`, fresh as unknown as FakeResponse],
    ]));
    await post(h, share({ text: 't' }));
    expect(inbox(h).has(`${ORIGIN}/share-inbox/old/0`)).toBe(false);
    expect(inbox(h).has(`${ORIGIN}/share-inbox/fresh/0`)).toBe(true);

    inbox(h).set(`${ORIGIN}/share-inbox/old2/0`, new Response('z', { headers: { 'x-created-at': '1' } }) as unknown as FakeResponse);
    h.dispatch('activate');
    await Promise.all(h.waitUntilPromises);
    expect(inbox(h).has(`${ORIGIN}/share-inbox/old2/0`)).toBe(false);
    expect(inbox(h).has(`${ORIGIN}/share-inbox/fresh/0`)).toBe(true);
  });

  it('a failing share still ends on the editor, never on an error page', async () => {
    const h = load('sw-main.js');
    const res = await post(h, { url: `${ORIGIN}/share-target`, method: 'POST', mode: 'navigate', formData: async () => { throw new Error('bad body'); } });
    expect(res.status).toBe(303);
    expect(new URL(res.headers.get('location')!).pathname).toBe('/ads/new');
  });

  it('keeps only image files and at most MAX_AD_IMAGES of them', async () => {
    const h = load('sw-main.js');
    const images = Array.from({ length: MAX_AD_IMAGES + 5 }, (_, i) => ({ name: `p${i}.jpg`, type: 'image/jpeg', body: String(i) }));
    const res = await post(h, share({}, [{ name: 'evil.html', type: 'text/html', body: '<x>' }, { name: 'doc.pdf', type: 'application/pdf', body: 'x' }, { name: 'iphone.heic', type: '', body: 'h' }, ...images]));
    const id = new URL(res.headers.get('location')!).searchParams.get('shared')!;
    const stored = [...inbox(h).keys()].filter((key) => key.includes(`/share-inbox/${id}/`));
    expect(stored).toHaveLength(MAX_AD_IMAGES);
    expect(decodeURIComponent(entry(h, `/share-inbox/${id}/0`).headers.get('x-file-name')!)).toBe('iphone.heic');
  });

  it('the worker\'s photo cap is the ad form cap (no second copy of the number)', () => {
    expect(Number(/const MAX_SHARE_FILES = (\d+);/.exec(read('sw-main.js'))![1])).toBe(MAX_AD_IMAGES);
  });

  const fakeForm = (fields: Record<string, string>, sizes: number[] = []): ShareRequest => ({
    url: `${ORIGIN}/share-target`, method: 'POST', mode: 'navigate',
    formData: async () => ({
      getAll: () => sizes.map((size, i) => ({ name: `p${i}.jpg`, type: 'image/jpeg', size })),
      get: (key: string) => fields[key] ?? null,
    }) as unknown as FormData,
  });

  it('refuses a share whose photos together are too large and stores nothing', async () => {
    const h = load('sw-main.js');
    const res = await post(h, fakeForm({}, [100 * 1024 * 1024, 100 * 1024 * 1024]));
    expect(res.status).toBe(303);
    const location = new URL(res.headers.get('location')!);
    expect(location.pathname).toBe('/ads/new');
    expect(location.searchParams.get('shareError')).toBe('too-large');
    expect(location.searchParams.get('shared')).toBeNull();
    expect(inbox(h).size).toBe(0);
  });

  it('accepts photos just under the total size cap', async () => {
    const h = load('sw-main.js');
    const res = await post(h, fakeForm({}, [70 * 1024 * 1024, 70 * 1024 * 1024]));
    expect(new URL(res.headers.get('location')!).searchParams.get('shared')).toBeTruthy();
  });

  it.each([['title', 201], ['text', 10001], ['url', 2001]])('refuses an oversize %s (%i characters)', async (key, length) => {
    const h = load('sw-main.js');
    const res = await post(h, share({ [key]: 'x'.repeat(length) }));
    expect(new URL(res.headers.get('location')!).searchParams.get('shareError')).toBe('text-too-long');
    expect(inbox(h).size).toBe(0);
  });

  it.each([['title', 200], ['text', 10000]])('accepts a %s at the limit', async (key, length) => {
    const h = load('sw-main.js');
    const res = await post(h, share({ [key]: 'x'.repeat(length) }));
    expect(new URL(res.headers.get('location')!).searchParams.get('shared')).toBeTruthy();
  });

  it('only POST /share-target is handled', () => {
    const h = load('sw-main.js');
    expect(h.request('/share-target', { method: 'GET', mode: 'navigate' }).respondWith).toHaveBeenCalledTimes(1); // GET navigations keep the offline fallback
    expect(h.request('/other', { method: 'POST' }).respondWith).not.toHaveBeenCalled();
  });
});

describe('sw-main.js offline drafts', () => {
  const PAGE_HTML = [
    '<html><head>',
    '<link rel="stylesheet" href="/_next/static/css/4f3c9a1b2c3d4e5f.css" data-precedence="next"/>',
    '<script src="/_next/static/chunks/webpack-0a1b2c3d4e5f6a7b.js" async=""></script>',
    '<script src="/_next/static/chunks/app/offline-draft/page-9f8e7d6c5b4a3210.js" async=""></script>',
    '<link rel="preload" as="font" href="/_next/static/media/font.woff2"/>',
    '<script>self.__next_f.push([1,"<script src=\\"/_next/static/chunks/not-a-tag.js\\">"])</script>',
    '<link rel="icon" href="/favicon.svg"/>',
    '</head><body></body></html>',
  ].join('');

  const draftFetch = (req: unknown) =>
    Promise.resolve(response(keyOf(req), keyOf(req).endsWith('/offline-draft') ? PAGE_HTML : 'asset'));

  it('install precaches offline-draft page and its static assets', async () => {
    const h = load('sw-main.js', { fetchImpl: draftFetch });
    h.dispatch('install');
    await Promise.all(h.waitUntilPromises);
    const cache = h.store.get('static-b2')!;
    expect(cache.has(`${ORIGIN}/offline-draft`)).toBe(true);
    for (const asset of [
      '/_next/static/css/4f3c9a1b2c3d4e5f.css',
      '/_next/static/chunks/webpack-0a1b2c3d4e5f6a7b.js',
      '/_next/static/chunks/app/offline-draft/page-9f8e7d6c5b4a3210.js',
      '/_next/static/media/font.woff2',
    ]) expect(cache.has(`${ORIGIN}${asset}`)).toBe(true);
    expect(cache.has(`${ORIGIN}/favicon.svg`)).toBe(false);
    expect(cache.has(`${ORIGIN}/_next/static/chunks/not-a-tag.js`)).toBe(false);
  });

  it('install survives a missing draft page and a redirecting one', async () => {
    const missing = load('sw-main.js', { fetchImpl: async (req) => (keyOf(req).endsWith('/offline-draft') ? response(keyOf(req), 'nope', false) : response(keyOf(req))) });
    missing.dispatch('install');
    await expect(Promise.all(missing.waitUntilPromises)).resolves.toBeDefined();
    expect(missing.store.get('static-b2')!.has(`${ORIGIN}/offline-draft`)).toBe(false);

    const redirected = load('sw-main.js', { fetchImpl: async (req) => ({ ...response(keyOf(req), PAGE_HTML), redirected: true }) });
    redirected.dispatch('install');
    await Promise.all(redirected.waitUntilPromises);
    expect(redirected.store.get('static-b2')!.has(`${ORIGIN}/offline-draft`)).toBe(false);

    const down = load('sw-main.js', { fetchImpl: async (req) => { if (keyOf(req).endsWith('/offline-draft')) throw new TypeError('Failed to fetch'); return response(keyOf(req)); } });
    down.dispatch('install');
    await expect(Promise.all(down.waitUntilPromises)).resolves.toBeDefined();
  });

  it('never caches the dev page or unhashed dev chunks', async () => {
    const DEV_HTML = [
      '<script src="/_next/static/chunks/webpack.js?v=17" async=""></script>',
      '<script src="/_next/static/chunks/app/offline-draft/page.js" async=""></script>',
      '<link rel="stylesheet" href="/_next/static/css/app/layout.css?v=17"/>',
    ].join('');
    const h = load('sw-main.js', { fetchImpl: async (req) => response(keyOf(req), keyOf(req).endsWith('/offline-draft') ? DEV_HTML : 'asset') });
    h.dispatch('install');
    await Promise.all(h.waitUntilPromises);
    const cache = h.store.get('static-b2')!;
    expect(cache.has(`${ORIGIN}/offline-draft`)).toBe(false);
    expect([...cache.keys()].filter((key) => key.includes('/_next/'))).toEqual([]);
    // Without the cached page the navigation goes to the network.
    const res = (await h.request('/offline-draft', { mode: 'navigate' }).promise()) as FakeResponse;
    expect(res.body).toBe(DEV_HTML);
  });

  it('offline-draft navigation served from cache when offline', async () => {
    let down = false;
    const h = load('sw-main.js', { fetchImpl: async (req) => { if (down) throw new TypeError('Failed to fetch'); return draftFetch(req); } });
    h.dispatch('install');
    await Promise.all(h.waitUntilPromises);
    down = true;
    const callsAfterInstall = h.fetch.mock.calls.length;
    const res = (await h.request('/offline-draft', { mode: 'navigate' }).promise()) as FakeResponse;
    expect(res.body).toBe(PAGE_HTML);
    await h.request('/offline-draft?from=banner', { mode: 'navigate' }).promise();
    expect(h.fetch.mock.calls.length).toBe(callsAfterInstall);
  });

  it('falls back to the network, then the offline page, when the draft page was never cached', async () => {
    const offline = response(`${ORIGIN}/offline.html`, 'offline');
    const h = load('sw-main.js', { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
    h.store.set('static-b2', new Map([[`${ORIGIN}/offline.html`, offline]]));
    expect(await h.request('/offline-draft', { mode: 'navigate' }).promise()).toBe(offline);
  });

  it('other pages are never served from the page cache', async () => {
    const h = load('sw-main.js', { fetchImpl: draftFetch });
    h.dispatch('install');
    await Promise.all(h.waitUntilPromises);
    const res = (await h.request('/ads/new', { mode: 'navigate' }).promise()) as FakeResponse;
    expect(res.url).toBe(`${ORIGIN}/ads/new`);
  });

  it('keeps the IndexedDB constants of draft-store.ts', () => {
    const source = read('sw-main.js');
    expect(source).toContain(`const DRAFT_DB = '${DRAFT_DB}';`);
    expect(source).toContain(`const DRAFT_DB_VERSION = ${DRAFT_DB_VERSION};`);
    expect(source).toContain(`const DRAFT_STORE = '${DRAFT_STORE}';`);
  });
});

describe('sw-main.js offline draft upload', () => {
  interface Call { url: string; method: string; auth: string | null; body: unknown; contentType: string | null }
  const json = (status: number, body: unknown) => ({
    url: '', status, ok: status >= 200 && status < 300, redirected: false, body: '', text: async () => JSON.stringify(body), json: async () => body, clone() { return this; },
  });

  interface Server { calls: Call[]; tokenValid: boolean; refreshStatus: number; failImage: number | null; offline: boolean; stored: Map<string, Set<number>>; refreshUser: string; accepted: string; afterMe: (() => void) | null; afterImage: (() => Promise<void>) | null }
  const newServer = (): Server => ({ calls: [], tokenValid: true, refreshStatus: 200, failImage: null, offline: false, stored: new Map(), refreshUser: 'u1', accepted: '', afterMe: null, afterImage: null });
  // Access tokens carry the user in `sub`, like the real ones; the worker only reads it.
  const tokenFor = (user: string) => `h.${Buffer.from(JSON.stringify({ sub: user })).toString('base64url')}.s`;

  const serverFetch = (server: Server, me = { id: 'u1' }) => async (input: unknown, init?: { method?: string; headers?: Record<string, string>; body?: unknown }) => {
    const url = new URL(typeof input === 'string' ? input : (input as { url: string }).url, ORIGIN).pathname;
    const headers = init?.headers ?? {};
    server.calls.push({ url, method: init?.method ?? 'GET', auth: headers.Authorization ?? null, body: init?.body, contentType: headers['Content-Type'] ?? null });
    if (server.offline) throw new TypeError('Failed to fetch');
    if (url === '/api/auth/refresh') {
      if (server.refreshStatus !== 200) return json(server.refreshStatus, { detail: 'no' });
      server.accepted = tokenFor(server.refreshUser);
      return json(200, { token: server.accepted });
    }
    // Bearer is enforced like getCurrentUser does: a cookie alone never authenticates.
    if (headers.Authorization !== `Bearer ${server.accepted}` || !server.tokenValid) return json(401, { detail: 'Authentication required' });
    if (url === '/api/auth/me') { server.afterMe?.(); return json(200, me); }
    const image = /\/images\/(\d+)$/.exec(url);
    const meta = url.startsWith('/api/offline-drafts/') && !image && init?.method === 'PUT';
    if (image && server.failImage === Number(image[1])) return json(500, { detail: 'Speicher voll' });
    const id = url.split('/')[3];
    if (image) {
      server.stored.set(id, (server.stored.get(id) ?? new Set()).add(Number(image[1])));
      await server.afterImage?.();
      return json(200, {});
    }
    if (meta) {
      const count = (JSON.parse(init!.body as string) as { imageCount: number }).imageCount;
      return json(200, { id, images: Array.from({ length: count }, (_, n) => (server.stored.get(id)?.has(n) ? `img-${n}.jpg` : '')) });
    }
    return json(200, {});
  };

  let idb: IDBFactory;
  beforeEach(() => {
    idb = new IDBFactory();
    globalThis.indexedDB = idb;
  });

  const photo = (text: string) => new Blob([text], { type: 'image/jpeg' });
  const draft = (overrides: Partial<DraftInput> = {}): DraftInput => ({
    ownerId: 'u1', title: 'Fahrrad', price: 80, priceType: 'NEGOTIABLE', description: 'Gut erhalten', images: [photo('a'), photo('b')], ...overrides,
  });
  const puts = (server: Server) => server.calls.filter((c) => c.method === 'PUT').map((c) => c.url);
  const run = async (h: Harness, port?: { postMessage: ReturnType<typeof vi.fn> }) => {
    h.dispatch('message', { data: { type: 'UPLOAD_DRAFTS' }, ports: port ? [port] : [] });
    await Promise.all(h.waitUntilPromises);
  };
  const loadWith = (server: Server, extra: { notification?: string; me?: { id: string } } = {}) =>
    load('sw-main.js', { idb, notification: extra.notification, fetchImpl: serverFetch(server, extra.me) });

  it('uploads own drafts image by image and deletes them locally', async () => {
    const saved = await saveDraft(draft());
    const server = newServer();
    const h = loadWith(server);
    const port = { postMessage: vi.fn() };
    await run(h, port);

    expect(puts(server)).toEqual([`/api/offline-drafts/${saved.id}`, `/api/offline-drafts/${saved.id}/images/0`, `/api/offline-drafts/${saved.id}/images/1`]);
    // The access token comes from the refresh cookie and travels as Bearer on every call after it.
    expect(server.calls[0]).toMatchObject({ url: '/api/auth/refresh', method: 'POST' });
    expect(server.calls.slice(1).every((c) => c.auth === `Bearer ${tokenFor('u1')}`)).toBe(true);
    expect(JSON.parse(server.calls.find((c) => c.url === `/api/offline-drafts/${saved.id}`)!.body as string)).toEqual({
      createdAt: saved.createdAt, title: 'Fahrrad', price: 80, priceType: 'NEGOTIABLE', description: 'Gut erhalten', imageCount: 2,
    });
    expect(await listDrafts('u1')).toEqual([]);
    expect(port.postMessage).toHaveBeenCalledWith({ uploaded: 1, failed: 0 });
  });

  it('uploads every ad field of the draft and none of the device-only state', async () => {
    const fields = {
      type: 'OFFER' as const, category: '210/217/damen', special_attributes: { condition_s: 'ok' }, shipping_type: 'SHIPPING' as const,
      shipping_options: ['DHL_5'], sell_directly: true, republication_interval: 14,
      auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE' as const, amount: 5, min_price: 10, delay_reposts: 0, delay_days: 0, on_update: false },
      contact_name: 'Max', contact_zipcode: '10115', contact_location: 'Berlin', contact_street: 'Hauptstraße 1', contact_phone: '0301234',
      description_prefix: 'Hallo', description_suffix: 'Gruß',
    };
    const saved = await saveDraft(draft({ ...fields, images: [] }));
    const server = newServer();
    await run(loadWith(server));
    const body = JSON.parse(server.calls.find((c) => c.url === `/api/offline-drafts/${saved.id}`)!.body as string);
    expect(body).toEqual({ ...fields, createdAt: saved.createdAt, title: 'Fahrrad', price: 80, priceType: 'NEGOTIABLE', description: 'Gut erhalten', imageCount: 0 });
    for (const local of ['id', 'ownerId', 'state', 'error', 'updatedAt', 'uploadedImages', 'images']) expect(body).not.toHaveProperty(local);
  });

  it('an old draft (written before the full form) uploads as before', async () => {
    const saved = await saveDraft(draft({ images: [] }));
    const server = newServer();
    await run(loadWith(server));
    expect(JSON.parse(server.calls.find((c) => c.url === `/api/offline-drafts/${saved.id}`)!.body as string)).toEqual({
      createdAt: saved.createdAt, title: 'Fahrrad', price: 80, priceType: 'NEGOTIABLE', description: 'Gut erhalten', imageCount: 0,
    });
  });

  it('uploads a draft record written before the full form (with its dead uploadedImages field)', async () => {
    const id = '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
    const v1 = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = idb.open(DRAFT_DB, 1);
      open.onupgradeneeded = () => { open.result.createObjectStore(DRAFT_STORE, { keyPath: 'id' }); };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = v1.transaction(DRAFT_STORE, 'readwrite');
      tx.objectStore(DRAFT_STORE).put({ id, ownerId: 'u1', createdAt: '2026-11-28T09:00:00.000Z', updatedAt: '2026-11-28T09:00:00.000Z', title: 'Alt', price: 80, priceType: 'NEGOTIABLE', description: 'x', images: [], uploadedImages: [], state: 'pending' });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    v1.close();

    const server = newServer();
    await run(loadWith(server)); // an old record uploads without its dead field
    expect(puts(server)).toEqual([`/api/offline-drafts/${id}`]);
    expect(JSON.parse(server.calls.find((c) => c.url === `/api/offline-drafts/${id}`)!.body as string)).not.toHaveProperty('uploadedImages');
    expect(await listDrafts('u1')).toEqual([]);
  });

  describe('category catalog for offline use', () => {
    const CATALOG = `${ORIGIN}/data/category_attributes.json?v=2.88.0`;
    const ask = (h: Harness, url: string) => {
      const port = { postMessage: vi.fn() };
      h.dispatch('message', { data: { type: 'CACHE_CATALOG', url }, ports: [port] });
      return { port, done: () => Promise.all(h.waitUntilPromises) };
    };

    it('stores the catalog in the static cache and answers ok', async () => {
      const h = load('sw-main.js');
      const { port, done } = ask(h, '/data/category_attributes.json?v=2.88.0');
      await done();
      expect(port.postMessage).toHaveBeenCalledWith({ ok: true });
      expect(h.store.get('static-b2')!.has(CATALOG)).toBe(true);
      // The next request is answered from the cache, also without a network.
      expect(h.fetch).toHaveBeenCalledTimes(1);
      await h.request('/data/category_attributes.json?v=2.88.0').promise();
      expect(h.fetch).toHaveBeenCalledTimes(1);
    });

    it('answers not ok when the network is down and caches nothing', async () => {
      const h = load('sw-main.js', { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } });
      const { port, done } = ask(h, '/data/category_attributes.json?v=2.88.0');
      await done();
      expect(port.postMessage).toHaveBeenCalledWith({ ok: false });
      expect(h.store.get('static-b2')?.has(CATALOG) ?? false).toBe(false);
    });

    it('fetches nothing but the catalog of its own origin', async () => {
      const h = load('sw-main.js');
      for (const url of ['https://evil.example/data/category_attributes.json', '/api/auth/me', '/data/other.json', 'http://']) {
        const { port, done } = ask(h, url);
        await done();
        expect(port.postMessage).toHaveBeenCalledWith({ ok: false });
      }
      expect(h.fetch).not.toHaveBeenCalled();
    });
  });

  it('resumes after interruption with only the missing images', async () => {
    const saved = await saveDraft(draft());
    const first = newServer();
    first.failImage = 1; // image 0 goes through, image 1 fails
    await run(loadWith(first));
    const [kept] = await listDrafts('u1');
    expect(kept.state).toBe('failed');

    const second = newServer();
    second.stored = first.stored; // the same server, still holding photo 0
    await run(loadWith(second));
    expect(puts(second)).toEqual([`/api/offline-drafts/${saved.id}`, `/api/offline-drafts/${saved.id}/images/1`]);
    expect(await listDrafts('u1')).toEqual([]);
  });

  it('server draft purged between runs → all photos re-sent, none lost', async () => {
    const saved = await saveDraft(draft());
    const first = newServer();
    first.failImage = 1; // photo 0 reaches the server, then the run is interrupted
    await run(loadWith(first));

    // Housekeeping removed the incomplete folder: the new server knows no photos, so every photo goes again.
    const second = newServer();
    await run(loadWith(second));
    expect(puts(second)).toEqual([`/api/offline-drafts/${saved.id}`, `/api/offline-drafts/${saved.id}/images/0`, `/api/offline-drafts/${saved.id}/images/1`]);
    expect([...(second.stored.get(saved.id) ?? [])].sort()).toEqual([0, 1]);
    expect(await listDrafts('u1')).toEqual([]);
  });

  it('forwards offline on the reply port and tells open pages a pass ended', async () => {
    await saveDraft(draft());
    const server = newServer();
    server.offline = true;
    const h = loadWith(server);
    const page = { postMessage: vi.fn() };
    (h.self.clients as { matchAll: ReturnType<typeof vi.fn> }).matchAll.mockResolvedValue([page]);
    const port = { postMessage: vi.fn() };
    await run(h, port);
    expect(port.postMessage).toHaveBeenCalledWith({ uploaded: 0, failed: 0, offline: true });
    expect(page.postMessage).toHaveBeenCalledWith({ type: 'DRAFTS_CHANGED' });
    expect(await listDrafts('u1')).toHaveLength(1);
  });

  it('skips drafts of another owner', async () => {
    await saveDraft(draft({ ownerId: 'u2', title: 'fremd' }));
    const mine = await saveDraft(draft({ title: 'mein', images: [] }));
    const server = newServer();
    await run(loadWith(server));
    expect(puts(server)).toEqual([`/api/offline-drafts/${mine.id}`]);
    expect((await listDrafts('u2')).map((d) => d.title)).toEqual(['fremd']);
  });

  it('stops when a refresh hands out another user\'s token mid-run (never uploads A\'s drafts into B\'s account)', async () => {
    await saveDraft(draft({ title: 'A eins', images: [photo('a'), photo('b')] }));
    await saveDraft(draft({ title: 'A zwei', images: [photo('c'), photo('d')] })); // same createdAt tick: either may go first, neither may finish
    const server = newServer();
    // After the identity check another user signs in on this device: the old token dies, the shared cookie now yields B.
    server.afterMe = () => { server.afterMe = null; server.afterImage = async () => { server.tokenValid = false; server.refreshUser = 'u2'; server.afterImage = null; }; };
    const port = { postMessage: vi.fn() };
    await run(loadWith(server), port);
    const bearers = server.calls.filter((c) => c.auth && c.auth !== `Bearer ${tokenFor('u1')}`);
    expect(bearers).toEqual([]); // nothing was ever sent with B's token
    expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({ needsLogin: true }));
    expect(await listDrafts('u1')).toHaveLength(2);
  });

  it('stops sending when the draft was deleted on the device mid-run', async () => {
    const saved = await saveDraft(draft({ images: [photo('a'), photo('b'), photo('c')] }));
    const server = newServer();
    server.afterImage = async () => {
      // „Löschen und abmelden“ while photo 0 is on its way
      await deleteDraft(saved.id);
    };
    const port = { postMessage: vi.fn() };
    await run(loadWith(server), port);
    expect(puts(server)).toEqual([`/api/offline-drafts/${saved.id}`, `/api/offline-drafts/${saved.id}/images/0`]);
    expect(await listDrafts('u1')).toEqual([]);
    expect(port.postMessage).toHaveBeenCalledWith({ uploaded: 0, failed: 0 });
  });

  it('does nothing without drafts (no auth traffic)', async () => {
    const server = newServer();
    const port = { postMessage: vi.fn() };
    await run(loadWith(server), port);
    expect(server.calls).toEqual([]);
    expect(port.postMessage).toHaveBeenCalledWith({ uploaded: 0, failed: 0 });
  });

  it('refreshes once on 401 then stops with needsLogin', async () => {
    await saveDraft(draft());
    const server = newServer();
    server.tokenValid = false; // every Bearer call is refused, even with a fresh token
    const port = { postMessage: vi.fn() };
    await run(loadWith(server), port);
    expect(server.calls.filter((c) => c.url === '/api/auth/refresh')).toHaveLength(2);
    expect(puts(server)).toEqual([]);
    expect(port.postMessage).toHaveBeenCalledWith({ uploaded: 0, failed: 0, needsLogin: true });
    expect(await listDrafts('u1')).toHaveLength(1);
  });

  it('a refresh refused with 401 keeps the drafts and asks for a login', async () => {
    await saveDraft(draft());
    const server = newServer();
    server.refreshStatus = 401;
    const port = { postMessage: vi.fn() };
    await run(loadWith(server), port);
    expect(server.calls.map((c) => c.url)).toEqual(['/api/auth/refresh']);
    expect(port.postMessage).toHaveBeenCalledWith({ uploaded: 0, failed: 0, needsLogin: true });
    expect(await listDrafts('u1')).toHaveLength(1);
  });

  it('failed upload keeps the draft with state failed and the reason', async () => {
    await saveDraft(draft());
    const server = newServer();
    server.failImage = 0;
    const port = { postMessage: vi.fn() };
    await run(loadWith(server), port);
    const [kept] = await listDrafts('u1');
    expect(kept).toMatchObject({ state: 'failed', error: 'Speicher voll' });
    expect(port.postMessage).toHaveBeenCalledWith({ uploaded: 0, failed: 1 });
  });

  it('an unreachable server leaves the draft pending without an error', async () => {
    await saveDraft(draft());
    const server = newServer();
    // Reachable for the login, gone for the upload.
    const inner = serverFetch(server);
    const flaky = load('sw-main.js', {
      idb,
      fetchImpl: async (input, init) => {
        if (new URL(input as string, ORIGIN).pathname.startsWith('/api/offline-drafts')) throw new TypeError('Failed to fetch');
        return inner(input, init);
      },
    });
    await run(flaky);
    const [kept] = await listDrafts('u1');
    expect(kept.state).toBe('pending');
    expect(kept.error).toBeUndefined();
  });

  it('sync event runs the same upload', async () => {
    const saved = await saveDraft(draft({ images: [] }));
    const server = newServer();
    const h = loadWith(server);
    h.dispatch('sync', { tag: 'upload-drafts' });
    await Promise.all(h.waitUntilPromises);
    expect(puts(server)).toEqual([`/api/offline-drafts/${saved.id}`]);
    expect(await listDrafts('u1')).toEqual([]);
  });

  it('ignores sync events of other tags', async () => {
    await saveDraft(draft());
    const server = newServer();
    const h = loadWith(server);
    h.dispatch('sync', { tag: 'something-else' });
    await Promise.all(h.waitUntilPromises);
    expect(server.calls).toEqual([]);
  });

  it('a failing sync (server unreachable) rejects so the browser retries it', async () => {
    await saveDraft(draft());
    const server = newServer();
    server.offline = true;
    const h = loadWith(server);
    h.dispatch('sync', { tag: 'upload-drafts' });
    await expect(Promise.all(h.waitUntilPromises)).rejects.toThrow('offline');
  });

  it('background run shows local notification', async () => {
    await saveDraft(draft({ images: [] }));
    await saveDraft(draft({ title: 'zweites', images: [] }));
    const h = loadWith(newServer(), { notification: 'granted' });
    h.dispatch('sync', { tag: 'upload-drafts' });
    await Promise.all(h.waitUntilPromises);
    const show = (h.self.registration as { showNotification: ReturnType<typeof vi.fn> }).showNotification;
    expect(show).toHaveBeenCalledTimes(1);
    expect(show.mock.calls[0][0]).toBe('Entwurf hochgeladen');
    expect(show.mock.calls[0][1]).toMatchObject({ body: '2 Entwürfe sind hochgeladen – unter „Anzeigen“ mit „Übernehmen“ zur Anzeige machen', tag: 'offline-drafts', data: { url: '/ads' } });
  });

  it('no system notification while a window is visible (foreground upload shows its own toast)', async () => {
    await saveDraft(draft({ images: [] }));
    const h = loadWith(newServer(), { notification: 'granted' });
    (h.self.clients as { matchAll: ReturnType<typeof vi.fn> }).matchAll.mockResolvedValue([{ visibilityState: 'hidden' }, { visibilityState: 'visible', postMessage: vi.fn() }]);
    h.dispatch('sync', { tag: 'upload-drafts' });
    await Promise.all(h.waitUntilPromises);
    expect((h.self.registration as { showNotification: ReturnType<typeof vi.fn> }).showNotification).not.toHaveBeenCalled();
  });

  it('shows no notification without permission or without an upload', async () => {
    await saveDraft(draft({ images: [] }));
    const denied = loadWith(newServer(), { notification: 'denied' });
    denied.dispatch('sync', { tag: 'upload-drafts' });
    await Promise.all(denied.waitUntilPromises);
    expect((denied.self.registration as { showNotification: ReturnType<typeof vi.fn> }).showNotification).not.toHaveBeenCalled();

    const idle = loadWith(newServer(), { notification: 'granted' });
    idle.dispatch('sync', { tag: 'upload-drafts' });
    await Promise.all(idle.waitUntilPromises);
    expect((idle.self.registration as { showNotification: ReturnType<typeof vi.fn> }).showNotification).not.toHaveBeenCalled();
  });

  it('an edited draft is kept (pending) instead of deleted after its upload', async () => {
    const saved = await saveDraft(draft({ images: [] }));
    const server = newServer();
    const inner = serverFetch(server);
    const h = load('sw-main.js', {
      idb,
      fetchImpl: async (input, init) => {
        const res = await (inner as (i: unknown, n?: unknown) => Promise<unknown>)(input, init);
        // The user edits the draft while the text is on its way.
        if ((init as { method?: string } | undefined)?.method === 'PUT') await saveDraft(draft({ id: saved.id, images: [], title: 'neu' }));
        return res;
      },
    });
    await run(h);
    const [kept] = await listDrafts('u1');
    expect(kept).toMatchObject({ title: 'neu', state: 'pending' });
  });

  it('writes the draft record once per run, not twice per photo', async () => {
    await saveDraft(draft({ images: [photo('a'), photo('b'), photo('c'), photo('d')] }));
    const server = newServer();
    const put = vi.spyOn(IDBObjectStore.prototype, 'put');
    try {
      await run(loadWith(server));
      // Only the „uploading“ marker is written; photos are read by key, never rewritten.
      expect(put).toHaveBeenCalledTimes(1);
    } finally {
      put.mockRestore();
    }
    expect(puts(server)).toHaveLength(5);
    expect(await listDrafts('u1')).toEqual([]);
  });
});
