import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { installMemoryStorage } from '@/lib/pwa/__tests__/push-fakes';
import type { TabMessage } from '@/lib/pwa/tab-sync';

const mocks = vi.hoisted(() => ({
  userId: 'u1' as string | undefined,
  role: 'admin' as 'admin' | 'user',
  useJobs: vi.fn(),
  newestOfAll: null as { user_id: string; status: string; started_at: string }[] | null,
  unread: 3,
  reviews: ["pending", "error"] as string[],
  jobs: [] as { user_id: string; status: string; started_at: string }[],
  syncAppBadge: vi.fn(),
  reloadPage: vi.fn(),
  steps: [] as string[],
  handler: null as ((m: TabMessage) => void) | null,
  stopListening: vi.fn(),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: mocks.userId ? { id: mocks.userId, role: mocks.role } : null }),
}));
vi.mock('@/hooks/useJobs', () => ({
  useJobs: (status?: string, mine = false) => {
    mocks.useJobs(status, mine);
    // The shared list is the newest 10 of ALL users; the own-jobs list is what `mine` asks the server for.
    return { data: { jobs: !mine && mocks.newestOfAll ? mocks.newestOfAll : mocks.jobs } };
  },
}));
vi.mock('@/hooks/useMessages', () => ({
  useUnreadCount: () => ({ data: { numUnreadMessages: mocks.unread } }),
  useResponderStatus: () => ({ data: { pendingCount: 1, pendingReplies: mocks.reviews.map((status) => ({ status })) } }),
}));
vi.mock('@/lib/pwa/sw-client', () => ({ syncAppBadge: mocks.syncAppBadge }));
vi.mock('@/lib/pwa/reload', () => ({ reloadPage: mocks.reloadPage }));
vi.mock('@/lib/pwa/push-device', () => ({
  reconcileDeviceOwnership: async (id: string) => { mocks.steps.push(`reconcile:${id}`); },
  healPushSubscription: async (id: string) => { mocks.steps.push(`heal:${id}`); },
}));
vi.mock('@/lib/pwa/tab-sync', () => ({
  listenTabMessages: (handler: (m: TabMessage) => void) => { mocks.handler = handler; return mocks.stopListening; },
}));
vi.mock('@/hooks/useDraftUploadTrigger', () => ({ useDraftUploadTrigger: vi.fn() }));
vi.mock('@/components/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui')>()),
  useToast: () => ({ toast: vi.fn() }),
}));
vi.mock('../InstallHint', () => ({ InstallHint: () => null }));
vi.mock('../ShareInboxNotice', () => ({ ShareInboxNotice: () => null }));

import { PwaHost } from '../PwaHost';
import { writeBadgeSources } from '@/lib/pwa/badge';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let client: QueryClient;

async function mount() {
  await act(async () => {
    root.render(<QueryClientProvider client={client}><PwaHost /></QueryClientProvider>);
  });
}

const lastBadge = () => mocks.syncAppBadge.mock.calls.at(-1)?.[0];

beforeEach(() => {
  installMemoryStorage();
  mocks.userId = 'u1';
  mocks.role = 'admin';
  mocks.unread = 3;
  mocks.reviews = ["pending", "error"];
  mocks.jobs = [{ user_id: 'u1', status: 'waiting_for_user', started_at: '2026-11-28T09:00:00Z' }];
  mocks.steps = [];
  mocks.handler = null;
  mocks.newestOfAll = null;
  for (const fn of [mocks.syncAppBadge, mocks.reloadPage, mocks.stopListening, mocks.useJobs]) fn.mockReset();
  client = new QueryClient();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('PwaHost window sync', () => {
  it('logout and login signals are not this component\'s business any more (AuthProvider handles them for every page)', async () => {
    await mount();
    act(() => mocks.handler!({ type: 'logout' }));
    act(() => mocks.handler!({ type: 'login', userId: 'u2' }));
    expect(mocks.reloadPage).not.toHaveBeenCalled();
  });

  it('a change in the other window refreshes only the named queries here', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await mount();
    act(() => mocks.handler!({ type: 'invalidate', keys: ['ads', 'jobs'] }));
    expect(invalidate).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['ads'] }));
    expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['jobs'] }));
  });

  it('stops listening on unmount', async () => {
    await mount();
    await act(async () => { root.unmount(); });
    expect(mocks.stopListening).toHaveBeenCalled();
    root = createRoot(host);
  });
});

describe('PwaHost device ownership', () => {
  it('drops a previous user\'s subscription first, then heals this user\'s', async () => {
    await mount();
    expect(mocks.steps).toEqual(['reconcile:u1', 'heal:u1']);
  });

  it('does nothing without a user', async () => {
    mocks.userId = undefined;
    await mount();
    expect(mocks.steps).toEqual([]);
  });
});

describe('PwaHost app badge', () => {
  it('sums unread messages, reviews and actions', async () => {
    await mount();
    expect(lastBadge()).toBe(3 + 2 + 1);
  });

  it('counts failed sends like the server badge source', async () => {
    mocks.reviews = ['error', 'sent'];
    await mount();
    expect(lastBadge()).toBe(3 + 1 + 1);
  });

  it('unchecking a source lowers the number immediately', async () => {
    await mount();
    await act(async () => { writeBadgeSources({ messages: false, reviews: true, actions: true }); });
    expect(lastBadge()).toBe(3);
    await act(async () => { writeBadgeSources({ messages: false, reviews: false, actions: false }); });
    expect(lastBadge()).toBe(0);
  });

  it('a stale terminal login_required job does not keep the badge', async () => {
    mocks.jobs = [
      { user_id: 'u1', status: 'login_required', started_at: '2026-11-28T08:00:00Z' },
      { user_id: 'u1', status: 'completed', started_at: '2026-11-28T09:00:00Z' },
    ];
    await mount();
    expect(lastBadge()).toBe(3 + 2);
  });

  it('an admin\'s badge ignores other users\' jobs, also a newer stale one', async () => {
    mocks.jobs = [
      { user_id: 'u2', status: 'waiting_for_user', started_at: '2026-11-28T10:00:00Z' },
      { user_id: 'u2', status: 'login_required', started_at: '2026-11-28T11:00:00Z' },
      { user_id: 'u1', status: 'completed', started_at: '2026-11-28T09:00:00Z' },
    ];
    await mount();
    expect(lastBadge()).toBe(3 + 2);
  });

  it('clears the icon number when the signed-in app goes away', async () => {
    await mount();
    await act(async () => { root.unmount(); });
    expect(lastBadge()).toBe(0);
    root = createRoot(host);
  });
});
describe('PwaHost jobs query', () => {
  it('admins ask for their own jobs only; everyone else shares the query the job pill polls', async () => {
    await mount();
    expect(mocks.useJobs).toHaveBeenCalledWith(undefined, true);
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    mocks.useJobs.mockReset();
    mocks.role = 'user';
    await mount();
    expect(mocks.useJobs).toHaveBeenCalledWith(undefined, false);
  });

  it('an admin\'s own waiting job older than the newest 10 jobs of all users still counts', async () => {
    mocks.newestOfAll = Array.from({ length: 10 }, (_, i) => ({ user_id: 'u2', status: 'completed', started_at: `2026-11-28T1${i}:00:00Z` }));
    mocks.jobs = [{ user_id: 'u1', status: 'waiting_for_user', started_at: '2026-11-27T09:00:00Z' }];
    await mount();
    expect(lastBadge()).toBe(3 + 2 + 1);
  });
});
