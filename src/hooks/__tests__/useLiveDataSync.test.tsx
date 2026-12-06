import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { RefreshResponse, StatsResponse } from '@/types/stats';

const { get, post, toast, ApiErrorMock } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  toast: vi.fn(),
  ApiErrorMock: class extends Error {
    constructor(public status: number, public detail: string) { super(detail); }
  },
}));
vi.mock('@/lib/api/client', () => ({ api: { get, post }, ApiError: ApiErrorMock }));
vi.mock('@/components/ui', () => ({ useToast: () => ({ toast }) }));

import { useLiveDataSync } from '../useLiveDataSync';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const stats = (over: Partial<StatsResponse> = {}): StatsResponse => ({
  last_updated: '2026-11-26T11:00:00.000Z', ads: {}, syncing: false, sync_status: 'ok', ...over,
});
const refreshed = (over: Partial<RefreshResponse> = {}): RefreshResponse => ({
  outcome: { status: 'ok', ads: 3 }, last_updated: '2026-11-26T12:00:00.000Z', syncing: false, sync_status: 'ok', ...over,
});

let root: Root;
let host: HTMLElement;
let client: QueryClient;
let latest: ReturnType<typeof useLiveDataSync>;

function Probe() {
  latest = useLiveDataSync();
  return null;
}

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const mount = async () => {
  await act(async () => {
    root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
  });
  await advance(1); // TanStack notifies observers on a 0 ms timer
};

beforeEach(() => {
  vi.useFakeTimers();
  get.mockReset();
  post.mockReset();
  toast.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('useLiveDataSync', () => {
  it('is not loaded before the first answer and then reports the age source', async () => {
    get.mockResolvedValue(stats());
    await mount();
    expect(latest.loaded).toBe(true);
    expect(latest.lastUpdated).toBe('2026-11-26T11:00:00.000Z');
    expect(latest.busy).toBe(false);
  });

  it('polls while the server syncs and reloads the ad list once it is done', async () => {
    get.mockResolvedValueOnce(stats({ syncing: true })).mockResolvedValue(stats({ last_updated: '2026-11-26T12:00:00.000Z' }));
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    await mount();
    expect(latest.busy).toBe(true);
    expect(get).toHaveBeenCalledTimes(1);

    await advance(3100);
    expect(get).toHaveBeenCalledTimes(2);
    expect(latest.busy).toBe(false);
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['ads'] });
  });

  it('does not reload the ad list when nothing was syncing', async () => {
    get.mockResolvedValue(stats());
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    await mount();
    await advance(10_000);
    expect(get).toHaveBeenCalledTimes(1);
    expect(invalidated).not.toHaveBeenCalledWith({ queryKey: ['ads'] });
  });

  it.each(['expired', 'no-session', 'blocked', 'unreachable'] as const)('a failed background sync (%s) shows nothing: no toast, not busy, refresh stays possible', async (sync_status) => {
    get.mockResolvedValueOnce(stats({ syncing: true })).mockResolvedValue(stats({ sync_status }));
    await mount();
    expect(latest.busy).toBe(true);
    await advance(3100);
    expect(latest.busy).toBe(false);
    expect(toast).not.toHaveBeenCalled();
    expect(latest).not.toHaveProperty('failureNote');
    post.mockResolvedValue(refreshed({ outcome: { status: sync_status }, sync_status }));
    await act(async () => { latest.refresh(); });
    expect(toast).toHaveBeenCalledWith('error', expect.any(String)); // the reason comes with the explicit click
  });

  it('keeps polling after a failed poll while the server is still syncing', async () => {
    get.mockResolvedValueOnce(stats({ syncing: true })).mockRejectedValueOnce(new Error('restarting')).mockResolvedValue(stats());
    await mount();
    await advance(3100); // poll fails
    expect(get).toHaveBeenCalledTimes(2);
    await advance(3100); // next poll still happens
    expect(get).toHaveBeenCalledTimes(3);
    expect(latest.busy).toBe(false);
  });

  it('says so when Kleinanzeigen reports no ads (the file stays as it is)', async () => {
    get.mockResolvedValue(stats());
    post.mockResolvedValue(refreshed({ outcome: { status: 'ok', ads: 0 } }));
    await mount();
    await act(async () => { latest.refresh(); });
    expect(toast).toHaveBeenCalledWith('info', 'Kleinanzeigen meldet keine Anzeigen – gespeicherte Daten bleiben unverändert');
  });

  it('refreshes explicitly, reloads stats and ads, and stays quiet on success', async () => {
    get.mockResolvedValue(stats());
    post.mockResolvedValue(refreshed());
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    await mount();
    await act(async () => { latest.refresh(); });
    expect(post).toHaveBeenCalledWith('/api/stats/refresh');
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['ads'] });
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['ad-stats'] });
    expect(toast).not.toHaveBeenCalled();
  });

  it.each([
    [{ status: 'expired' }, 'Kleinanzeigen-Sitzung abgelaufen – bitte im Bot einloggen'],
    [{ status: 'blocked' }, 'Kleinanzeigen hat den Abgleich abgelehnt – später erneut versuchen'],
    [{ status: 'unreachable' }, 'Kleinanzeigen nicht erreichbar – später erneut versuchen'],
  ] as const)('toasts the reason when the refresh fails: %j', async (outcome, text) => {
    get.mockResolvedValue(stats());
    post.mockResolvedValue(refreshed({ outcome, sync_status: outcome.status }));
    await mount();
    await act(async () => { latest.refresh(); });
    expect(toast).toHaveBeenCalledWith('error', text);
  });

  it('says why a refresh was skipped while a bot job runs', async () => {
    get.mockResolvedValue(stats());
    post.mockResolvedValue(refreshed({ outcome: { status: 'skipped', reason: 'job-running' } }));
    await mount();
    await act(async () => { latest.refresh(); });
    expect(toast).toHaveBeenCalledWith('info', expect.stringContaining('Bot-Lauf'));
  });

  it('counts the one-per-minute wait down on the button and ignores clicks meanwhile', async () => {
    get.mockResolvedValue(stats());
    post.mockResolvedValue(refreshed());
    await mount();
    await act(async () => { latest.refresh(); });
    expect(latest.cooldownSeconds).toBe(60);
    await act(async () => { latest.refresh(); });
    expect(post).toHaveBeenCalledTimes(1);
    await advance(30_000);
    expect(latest.cooldownSeconds).toBe(30);
    await advance(30_000);
    expect(latest.cooldownSeconds).toBe(0);
    await act(async () => { latest.refresh(); });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('restarts the wait when the server refuses (429) instead of a toast, and toasts other failures', async () => {
    get.mockResolvedValue(stats());
    await mount();
    // The refusal arrives late: only the 429 handling (not the click itself) can put the wait back to a full minute.
    const refused = Promise.withResolvers<never>();
    post.mockReturnValueOnce(refused.promise);
    await act(async () => { latest.refresh(); });
    await advance(50_000);
    expect(latest.cooldownSeconds).toBe(10);
    await act(async () => { refused.reject(new ApiErrorMock(429, 'Too many attempts')); });
    await advance(1);
    expect(toast).not.toHaveBeenCalled();
    expect(latest.cooldownSeconds).toBe(60);
    await advance(60_000);
    post.mockRejectedValueOnce(new Error('network'));
    await act(async () => { latest.refresh(); });
    expect(toast).toHaveBeenLastCalledWith('error', 'Aktualisieren fehlgeschlagen');
  });

  it('an explicit refresh runs during a refusal (only the 60 s limit guards it)', async () => {
    get.mockResolvedValue(stats({ sync_status: 'blocked' }));
    await mount();
    await act(async () => { latest.refresh(); });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('names a busy browser as info, not as an error', async () => {
    post.mockResolvedValueOnce({ outcome: { status: 'deferred' }, syncing: false, sync_status: 'deferred', last_updated: null });
    await mount();
    await act(async () => { latest.refresh(); });
    expect(toast).toHaveBeenLastCalledWith('info', 'Browser gerade belegt (Bot oder Login-Fenster) – Abgleich folgt automatisch');
  });

  it('exposes deferred while the last sync waits for a free browser, and not for other statuses', async () => {
    get.mockResolvedValue(stats({ sync_status: 'deferred' }));
    await mount();
    expect(latest.deferred).toBe(true);
    get.mockResolvedValue(stats({ sync_status: 'blocked' }));
    await act(async () => { await client.invalidateQueries(); });
    await advance(1);
    expect(latest.deferred).toBe(false);
  });

  // The retry after the drain / the login window closing is server-side: an open page must look again by itself.
  it('polls /api/stats every 60 s while deferred, so the line disappears after the server-side retry', async () => {
    get.mockResolvedValue(stats({ sync_status: 'deferred' }));
    await mount();
    expect(latest.deferred).toBe(true);
    expect(get).toHaveBeenCalledTimes(1);
    get.mockResolvedValue(stats({ sync_status: 'ok', last_updated: '2026-11-26T12:30:00.000Z' }));
    await advance(59_000);
    expect(get).toHaveBeenCalledTimes(1);
    await advance(2_000);
    expect(get).toHaveBeenCalledTimes(2);
    expect(latest.deferred).toBe(false);
    await advance(120_000);
    expect(get).toHaveBeenCalledTimes(2);  // no polling once the sync is not deferred any more
  });
});
