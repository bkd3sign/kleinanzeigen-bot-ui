import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fakeSubscription, installFakeBrowser, installMemoryStorage, removeFakeBrowser } from '@/lib/pwa/__tests__/push-fakes';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { User } from '@/types/auth';
import type { TabMessage } from '@/lib/pwa/tab-sync';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  broadcast: vi.fn(),
  clearUserCaches: vi.fn(async () => {}),
  steps: [] as string[],
  refresh: vi.fn(async (): Promise<{ token: string } | { error: 'network' | 'invalid' }> => ({ error: 'invalid' })),
  waitForHeal: vi.fn(async (): Promise<void> => {}),
  tabHandler: null as ((m: TabMessage) => void) | null,
  reloadPage: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('@/lib/api/client', () => ({ tryRefreshTokenDetailed: () => mocks.refresh(), api: {} }));
vi.mock('@/lib/pwa/tab-sync', () => ({
  broadcast: mocks.broadcast,
  listenTabMessages: (handler: (m: TabMessage) => void) => { mocks.tabHandler = handler; return () => { mocks.tabHandler = null; }; },
}));
vi.mock('@/lib/pwa/reload', () => ({ reloadPage: mocks.reloadPage }));
vi.mock('@/lib/pwa/sw-client', () => ({ clearUserCaches: mocks.clearUserCaches }));
vi.mock('@/lib/pwa/push-device', async (importOriginal) => ({ ...(await importOriginal<object>()), waitForHeal: mocks.waitForHeal }));

import { AuthProvider } from '../AuthContext';
import { useAuth } from '@/hooks/useAuth';
import { logoutGuards } from '@/lib/pwa/logout-guards';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const USER: User = { id: 'u1', email: 'a@b.de', role: 'user', display_name: 'Anna' };
// A JWT-shaped token far from expiry: init keeps the stored session instead of refreshing it.
const TOKEN = `h.${btoa(JSON.stringify({ exp: 4102444800 }))}.s`;
const ENDPOINT = 'https://push.example.test/mine';

let root: Root;
let host: HTMLElement;
let auth: ReturnType<typeof useAuth>;
let queryClient: QueryClient;

function Probe() {
  auth = useAuth();
  return null;
}

async function mount() {
  await act(async () => { root.render(<QueryClientProvider client={queryClient}><AuthProvider><Probe /></AuthProvider></QueryClientProvider>); });
  await act(async () => { await Promise.resolve(); });
}

/** Records the order of server calls; `deleteHangs` leaves the push DELETE unanswered. */
function stubFetch(deleteHangs = false) {
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    if (url === '/api/push/subscriptions' && init?.method === 'DELETE') {
      mocks.steps.push('push-delete');
      if (deleteHangs) return new Promise(() => {});
    }
    if (url === '/api/auth/logout') mocks.steps.push('session-cleared');
    return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
  }));
}

beforeEach(async () => {
  installMemoryStorage();
  mocks.steps = [];
  Object.values(mocks.router).forEach((fn) => fn.mockReset());
  mocks.broadcast.mockReset();
  mocks.reloadPage.mockReset();
  mocks.clearUserCaches.mockReset();
  mocks.refresh.mockReset();
  mocks.refresh.mockImplementation(async () => ({ error: 'invalid' }));
  mocks.clearUserCaches.mockImplementation(async () => { mocks.steps.push('caches-cleared'); });
  logoutGuards.length = 0;
  stubFetch();
  const sub = fakeSubscription(ENDPOINT);
  sub.unsubscribe.mockImplementation(async () => { mocks.steps.push('local-unsubscribe'); return true; });
  installFakeBrowser(sub);
  localStorage.setItem('token', TOKEN);
  localStorage.setItem('user', JSON.stringify(USER));
  queryClient = new QueryClient();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await mount();
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  removeFakeBrowser();
  vi.useRealTimers();
});

describe('AuthContext logout', () => {
  it('logout unsubscribes this device, then clears caches, then clears session', async () => {
    mocks.steps.length = 0;
    let result: boolean | undefined;
    await act(async () => { result = await auth.logout(); });
    expect(result).toBe(true);
    expect(mocks.steps).toEqual(['push-delete', 'local-unsubscribe', 'caches-cleared', 'session-cleared']);
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('user')).toBeNull();
    expect(mocks.broadcast).toHaveBeenCalledWith({ type: 'logout' });
  });

  it('sends the delete with the still valid token', async () => {
    await act(async () => { await auth.logout(); });
    const del = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'DELETE');
    expect(del?.[1]).toMatchObject({ headers: expect.objectContaining({ Authorization: `Bearer ${TOKEN}` }) });
  });

  it('logout still completes when DELETE hangs 3 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    stubFetch(true);
    mocks.steps.length = 0;
    let result: boolean | undefined;
    const pending = act(async () => { result = await auth.logout(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    await pending;
    expect(result).toBe(true);
    expect(mocks.steps).toContain('session-cleared');
    expect(localStorage.getItem('token')).toBeNull();
  });

  it('stays signed in when a guard says no', async () => {
    logoutGuards.push(async () => false);
    mocks.steps.length = 0;
    let result: boolean | undefined;
    await act(async () => { result = await auth.logout(); });
    expect(result).toBe(false);
    expect(mocks.steps).toEqual([]);
    expect(localStorage.getItem('token')).toBe(TOKEN);
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });

  it('runs the guards in order and stops at the first no', async () => {
    const calls: string[] = [];
    logoutGuards.push(async () => { calls.push('first'); return true; });
    logoutGuards.push(async () => { calls.push('second'); return false; });
    logoutGuards.push(async () => { calls.push('third'); return true; });
    await act(async () => { await auth.logout(); });
    expect(calls).toEqual(['first', 'second']);
  });

  it('waits for a running push self-repair before it removes this device\'s subscription', async () => {
    let finishHeal!: () => void;
    mocks.waitForHeal.mockImplementationOnce(() => new Promise<void>((resolve) => { finishHeal = resolve; }));
    mocks.steps.length = 0;
    let result: boolean | undefined;
    const pending = act(async () => { result = await auth.logout(); });
    await act(async () => { await Promise.resolve(); });
    expect(mocks.waitForHeal).toHaveBeenCalledWith('u1');
    expect(mocks.steps).toEqual([]);
    await act(async () => { finishHeal(); });
    await pending;
    expect(result).toBe(true);
    expect(mocks.steps).toEqual(['push-delete', 'local-unsubscribe', 'caches-cleared', 'session-cleared']);
  });
});

describe('AuthContext cache on session end', () => {
  const seed = () => queryClient.setQueryData(['ads'], [{ title: 'Fahrrad von Anna' }]);

  it('logout empties the query cache so the next user never sees this user\'s data', async () => {
    seed();
    await act(async () => { await auth.logout(); });
    expect(queryClient.getQueryData(['ads'])).toBeUndefined();
  });

  it('a logout from another window and a rejected refresh empty it too', async () => {
    seed();
    await act(async () => { mocks.tabHandler!({ type: 'logout' }); });
    expect(queryClient.getQueryData(['ads'])).toBeUndefined();
  });

  async function remount(token: string) {
    await act(async () => { root.unmount(); });
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(USER));
    root = createRoot(host);
    await mount();
  }

  it('a rejected refresh at start-up empties it (expired token, refresh cookie no longer valid)', async () => {
    seed();
    mocks.refresh.mockImplementation(async () => ({ error: 'invalid' }));
    await remount(`h.${btoa(JSON.stringify({ exp: 1 }))}.s`);
    expect(auth.user).toBeNull();
    expect(queryClient.getQueryData(['ads'])).toBeUndefined();
  });

  it('a session the server no longer accepts (401 on the periodic check) empties it', async () => {
    mocks.refresh.mockImplementation(async () => ({ error: 'network' }));
    vi.stubGlobal('fetch', vi.fn(async (url: string) => (url === '/api/auth/me' ? { ok: false, status: 401, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({}) })));
    seed();
    await remount(TOKEN);
    await act(async () => { await Promise.resolve(); });
    expect(auth.user).toBeNull();
    expect(queryClient.getQueryData(['ads'])).toBeUndefined();
  });

  it('a logout kept by a guard keeps the cache', async () => {
    seed();
    logoutGuards.push(async () => false);
    await act(async () => { await auth.logout(); });
    expect(queryClient.getQueryData(['ads'])).toBeDefined();
  });
});

describe('AuthContext window sync', () => {
  it('login tells the other windows which user signed in', async () => {
    await act(async () => { auth.login('t2', { ...USER, id: 'u2' }); });
    expect(mocks.broadcast).toHaveBeenCalledWith({ type: 'login', userId: 'u2' });
  });

  it('a logout received from another window ends the session without a broadcast and forgets the device owner', async () => {
    expect(localStorage.getItem('pwa-user-id')).toBe('u1');
    await act(async () => { mocks.tabHandler!({ type: 'logout' }); });
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('pwa-user-id')).toBeNull();
    expect(mocks.router.replace).toHaveBeenCalledWith('/login');
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });

  it('a login of another user in another window reloads this one; the same user changes nothing', async () => {
    await act(async () => { mocks.tabHandler!({ type: 'login', userId: 'u1' }); });
    expect(mocks.reloadPage).not.toHaveBeenCalled();
    await act(async () => { mocks.tabHandler!({ type: 'login', userId: 'u2' }); });
    expect(mocks.reloadPage).toHaveBeenCalledTimes(1);
  });

  it('a window without a session (login page) ignores the signals', async () => {
    await act(async () => { root.unmount(); });
    localStorage.clear();
    root = createRoot(host);
    await mount();
    mocks.router.replace.mockClear();
    await act(async () => { mocks.tabHandler!({ type: 'logout' }); });
    await act(async () => { mocks.tabHandler!({ type: 'login', userId: 'u2' }); });
    expect(mocks.router.replace).not.toHaveBeenCalled();
    expect(mocks.reloadPage).not.toHaveBeenCalled();
  });
});

describe('AuthContext offline session', () => {
  const EXPIRED = `h.${btoa(JSON.stringify({ exp: 1 }))}.s`;

  async function remount(token: string) {
    await act(async () => { root.unmount(); });
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(USER));
    root = createRoot(host);
    await mount();
  }

  it('offline refresh keeps token and user', async () => {
    mocks.refresh.mockImplementation(async () => ({ error: 'network' }));
    mocks.router.replace.mockReset();
    await remount(EXPIRED);
    expect(auth.user?.id).toBe('u1');
    expect(auth.token).toBe(EXPIRED);
    expect(localStorage.getItem('token')).toBe(EXPIRED);
    expect(localStorage.getItem('user')).not.toBeNull();
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });

  it('401 refresh still clears the session', async () => {
    mocks.refresh.mockImplementation(async () => ({ error: 'invalid' }));
    await remount(EXPIRED);
    expect(auth.user).toBeNull();
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('user')).toBeNull();
  });

  it('a good refresh restores the session with the new token', async () => {
    mocks.refresh.mockImplementation(async () => ({ token: TOKEN }));
    await remount(EXPIRED);
    expect(auth.user?.id).toBe('u1');
    expect(auth.token).toBe(TOKEN);
  });

  it('a fresh token survives a network error on the start-up refresh', async () => {
    mocks.refresh.mockImplementation(async () => ({ error: 'network' }));
    await remount(TOKEN);
    expect(auth.user?.id).toBe('u1');
    expect(auth.token).toBe(TOKEN);
  });

  it('remembers the signed-in user for the offline draft page and follows a new login', async () => {
    expect(localStorage.getItem('pwa-user-id')).toBe('u1');
    await act(async () => { auth.login(TOKEN, { ...USER, id: 'u2' }); });
    expect(localStorage.getItem('pwa-user-id')).toBe('u2');
  });

  it('after A logs out the device no longer belongs to A', async () => {
    expect(localStorage.getItem('pwa-user-id')).toBe('u1');
    await act(async () => { await auth.logout(); });
    expect(localStorage.getItem('pwa-user-id')).toBeNull();
  });

  it('a session ended by a rejected refresh also forgets the owner', async () => {
    mocks.refresh.mockImplementation(async () => ({ error: 'invalid' }));
    await remount(EXPIRED);
    expect(localStorage.getItem('pwa-user-id')).toBeNull();
  });

  it('an offline start keeps the owner for the draft page', async () => {
    mocks.refresh.mockImplementation(async () => ({ error: 'network' }));
    await remount(EXPIRED);
    expect(localStorage.getItem('pwa-user-id')).toBe('u1');
  });

  describe('syncUser with a token near expiry', () => {
    const NEAR = `h.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 10 }))}.s`;
    const meCalls = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/auth/me');

    it('keeps the session and skips /api/auth/me when the refresh fails with a network error', async () => {
      mocks.refresh.mockImplementationOnce(async () => ({ token: NEAR })).mockImplementation(async () => ({ error: 'network' }));
      vi.mocked(fetch).mockClear();
      mocks.router.replace.mockReset();
      const callsBefore = mocks.refresh.mock.calls.length;
      await remount(EXPIRED);
      expect(mocks.refresh.mock.calls.length - callsBefore).toBe(2); // start-up refresh, then the proactive one inside syncUser
      expect(meCalls()).toHaveLength(0);
      expect(auth.user?.id).toBe('u1');
      expect(auth.token).toBe(NEAR);
      expect(localStorage.getItem('token')).not.toBeNull(); // the mocked refresh does not store a token itself
      expect(localStorage.getItem('user')).not.toBeNull();
      expect(mocks.router.replace).not.toHaveBeenCalled();
    });

    it('clears the session when the refresh is rejected', async () => {
      mocks.refresh.mockImplementationOnce(async () => ({ token: NEAR })).mockImplementation(async () => ({ error: 'invalid' }));
      vi.mocked(fetch).mockClear();
      await remount(EXPIRED);
      expect(meCalls()).toHaveLength(0);
      expect(auth.user).toBeNull();
      expect(localStorage.getItem('token')).toBeNull();
      expect(localStorage.getItem('user')).toBeNull();
    });
  });
});
