import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { fetchAdStats, loadStats, syncOnlineIdsFromApi, isWorkspaceJobRunning } = vi.hoisted(() => ({
  fetchAdStats: vi.fn(),
  loadStats: vi.fn(),
  syncOnlineIdsFromApi: vi.fn(),
  isWorkspaceJobRunning: vi.fn(),
}));
vi.mock('@/lib/stats/stats-fetcher', () => ({ fetchAdStats, loadStats }));
vi.mock('@/lib/bot/hooks', () => ({ syncOnlineIdsFromApi }));
vi.mock('@/lib/bot/jobs', () => ({ isWorkspaceJobRunning }));

import { syncLiveStatus, getSyncState, retryDeferredSync, MIN_SYNC_INTERVAL_MS } from '../live-sync';
import { syncKaState, BACKOFF_MS } from '../sync-flight';
const MIN = 60_000;
const ADS = [{ id: 1 }, { id: 2 }] as never[];
let ws: string;
let counter = 0;

function lastUpdatedAgo(minutes: number | null): void {
  loadStats.mockReturnValue({ last_updated: minutes === null ? '' : new Date(Date.now() - minutes * MIN).toISOString(), ads: {} });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-26T12:00:00Z'));
  ws = `/tmp/live-sync-${counter++}`; // module state is per workspace: a fresh path per test
  fetchAdStats.mockReset().mockResolvedValue({ status: 'ok', ads: ADS });
  loadStats.mockReset();
  syncOnlineIdsFromApi.mockReset();
  isWorkspaceJobRunning.mockReset().mockReturnValue(false);
  lastUpdatedAgo(60);
});
afterEach(() => vi.useRealTimers());

describe('syncLiveStatus', () => {
  it('fetches once for two simultaneous calls (single-flight)', async () => {
    const first = syncLiveStatus(ws);
    const second = syncLiveStatus(ws);
    expect(await first).toEqual({ status: 'ok', ads: 2 });
    expect(await second).toEqual({ status: 'ok', ads: 2 });
    expect(fetchAdStats).toHaveBeenCalledTimes(1);
  });

  it('keeps workspaces apart', async () => {
    await Promise.all([syncLiveStatus(ws), syncLiveStatus(`${ws}-other`)]);
    expect(fetchAdStats).toHaveBeenCalledTimes(2);
  });

  it('mirrors the online ids exactly like a bot job does', async () => {
    await syncLiveStatus(ws);
    expect(fetchAdStats).toHaveBeenCalledWith(ws, { browserPort: undefined });
    expect(syncOnlineIdsFromApi).toHaveBeenCalledWith(ws, ADS);
    expect(getSyncState(ws).sync_status).toBe('ok');
  });

  it('reports syncing while the request runs', async () => {
    const pending = Promise.withResolvers<unknown>();
    fetchAdStats.mockReturnValue(pending.promise);
    const running = syncLiveStatus(ws);
    expect(getSyncState(ws).syncing).toBe(true);
    pending.resolve({ status: 'ok', ads: ADS });
    await running;
    expect(getSyncState(ws).syncing).toBe(false);
  });

  it('skips while the last sync is younger than the minimum interval', async () => {
    lastUpdatedAgo(5);
    expect(await syncLiveStatus(ws)).toEqual({ status: 'skipped', reason: 'fresh' });
    expect(fetchAdStats).not.toHaveBeenCalled();
    lastUpdatedAgo(MIN_SYNC_INTERVAL_MS / MIN + 1);
    expect((await syncLiveStatus(ws)).status).toBe('ok');
  });

  // GET /api/stats runs this on every request: a recent attempt answers it without parsing .ad-stats.json.
  it('does not read the stats file while the last attempt is recent', async () => {
    await syncLiveStatus(ws);
    loadStats.mockClear();
    expect(await syncLiveStatus(ws)).toEqual({ status: 'skipped', reason: 'fresh' });
    expect(loadStats).not.toHaveBeenCalled();
  });

  it('syncs when no stats file exists yet', async () => {
    lastUpdatedAgo(null);
    expect((await syncLiveStatus(ws)).status).toBe('ok');
  });

  it('lets an explicit refresh ignore the interval', async () => {
    lastUpdatedAgo(1);
    expect((await syncLiveStatus(ws, { force: true })).status).toBe('ok');
  });

  it('does not ask again within the interval after an empty answer left last_updated untouched', async () => {
    fetchAdStats.mockResolvedValue({ status: 'ok', ads: [] });
    await syncLiveStatus(ws);
    expect(await syncLiveStatus(ws)).toEqual({ status: 'skipped', reason: 'fresh' });
    expect(fetchAdStats).toHaveBeenCalledTimes(1);
  });

  it('never runs while a bot job of the workspace runs', async () => {
    isWorkspaceJobRunning.mockReturnValue(true);
    expect(await syncLiveStatus(ws, { force: true })).toEqual({ status: 'skipped', reason: 'job-running' });
    expect(isWorkspaceJobRunning).toHaveBeenCalledWith(ws);
    expect(fetchAdStats).not.toHaveBeenCalled();
  });

  it.each(['expired', 'no-session'] as const)('%s keeps the old file and backs off for 60 minutes', async (status) => {
    fetchAdStats.mockResolvedValue({ status });
    expect(await syncLiveStatus(ws)).toEqual({ status });
    expect(syncOnlineIdsFromApi).not.toHaveBeenCalled();
    expect(getSyncState(ws).sync_status).toBe(status);

    vi.setSystemTime(Date.now() + BACKOFF_MS - MIN);
    expect(await syncLiveStatus(ws)).toEqual({ status: 'skipped', reason: 'backoff' });
    expect(fetchAdStats).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 2 * MIN);
    fetchAdStats.mockResolvedValue({ status: 'ok', ads: ADS });
    expect((await syncLiveStatus(ws)).status).toBe('ok');
    expect(getSyncState(ws).sync_status).toBe('ok');
  });

  it('lets an explicit refresh retry an expired session (the user may just have logged in)', async () => {
    fetchAdStats.mockResolvedValueOnce({ status: 'expired' });
    await syncLiveStatus(ws);
    expect((await syncLiveStatus(ws, { force: true })).status).toBe('ok');
  });

  it('backs a refusal off for a background sync, but an explicit refresh always runs', async () => {
    fetchAdStats.mockResolvedValue({ status: 'blocked' });
    expect(await syncLiveStatus(ws)).toEqual({ status: 'blocked' });
    expect(getSyncState(ws).sync_status).toBe('blocked');
    expect(await syncLiveStatus(ws)).toEqual({ status: 'skipped', reason: 'backoff' });
    expect(fetchAdStats).toHaveBeenCalledTimes(1);
    fetchAdStats.mockResolvedValue({ status: 'ok', ads: ADS });
    expect((await syncLiveStatus(ws, { force: true })).status).toBe('ok');
    expect(fetchAdStats).toHaveBeenCalledTimes(2);
  });

  it('lets the background sync ask again once the 5 minute step has passed', async () => {
    fetchAdStats.mockResolvedValue({ status: 'blocked' });
    await syncLiveStatus(ws);
    vi.setSystemTime(Date.now() + 5 * MIN + 1000);
    lastUpdatedAgo(60);
    expect(await syncLiveStatus(ws)).toEqual({ status: 'blocked' });
    expect(fetchAdStats).toHaveBeenCalledTimes(2);
  });

  it('a deferred attempt counts as fresh for 60 s only: no request loop while the browser stays busy', async () => {
    fetchAdStats.mockResolvedValueOnce({ status: 'deferred' });
    expect(await syncLiveStatus(ws)).toEqual({ status: 'deferred' });
    expect(getSyncState(ws).sync_status).toBe('deferred');
    expect(await syncLiveStatus(ws)).toEqual({ status: 'skipped', reason: 'fresh' });
    expect(getSyncState(ws).syncing).toBe(false);
    expect(fetchAdStats).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 61_000);
    expect((await syncLiveStatus(ws)).status).toBe('ok');
    expect(fetchAdStats).toHaveBeenCalledTimes(2);
  });

  it('waits one interval after KA was unreachable', async () => {
    fetchAdStats.mockResolvedValue({ status: 'unreachable' });
    expect(await syncLiveStatus(ws)).toEqual({ status: 'unreachable' });
    expect(await syncLiveStatus(ws)).toEqual({ status: 'skipped', reason: 'fresh' });
  });

  it('turns a thrown error into an unreachable outcome and frees the slot', async () => {
    fetchAdStats.mockRejectedValueOnce(new Error('disk full'));
    expect(await syncLiveStatus(ws)).toEqual({ status: 'unreachable' });
    expect(getSyncState(ws).syncing).toBe(false);
    expect((await syncLiveStatus(ws, { force: true })).status).toBe('ok');
  });
});

describe('job syncs and live syncs share one request', () => {
  it('a GET right after a bot run joins the job sync that is still running (one fetch)', async () => {
    const pending = Promise.withResolvers<unknown>();
    fetchAdStats.mockReturnValue(pending.promise);
    const jobSync = syncKaState(ws, syncOnlineIdsFromApi); // what hooks.ts / runner.ts start after a run
    const page = syncLiveStatus(ws);
    expect(getSyncState(ws).syncing).toBe(true);
    pending.resolve({ status: 'ok', ads: ADS });
    expect(await page).toEqual({ status: 'ok', ads: 2 });
    await jobSync;
    expect(fetchAdStats).toHaveBeenCalledTimes(1);
  });

  it('a finished job sync counts as an attempt: no second fetch inside the interval', async () => {
    await syncKaState(ws, syncOnlineIdsFromApi);
    expect(await syncLiveStatus(ws)).toEqual({ status: 'skipped', reason: 'fresh' });
    expect(fetchAdStats).toHaveBeenCalledTimes(1);
  });

  it('a bot run that synced fine ends the backoff of an earlier refusal', async () => {
    fetchAdStats.mockResolvedValueOnce({ status: 'blocked' });
    await syncLiveStatus(ws);
    await syncKaState(ws, syncOnlineIdsFromApi);
    expect(getSyncState(ws).sync_status).toBe('ok');
    expect((await syncLiveStatus(ws, { force: true })).status).toBe('ok');
    expect(fetchAdStats).toHaveBeenCalledTimes(3);
  });
});

describe('getSyncState', () => {
  it('is idle without sync status for a workspace that never synced', () => {
    expect(getSyncState(`${ws}-never`)).toEqual({ syncing: false, sync_status: null });
  });

  it('has no paused_until, not even during a refusal backoff', async () => {
    fetchAdStats.mockResolvedValueOnce({ status: 'blocked' });
    await syncLiveStatus(ws);
    expect(getSyncState(ws)).toEqual({ syncing: false, sync_status: 'blocked' });
    expect('paused_until' in getSyncState(ws)).toBe(false);
  });
});

describe('retryDeferredSync', () => {
  it('re-runs only workspaces whose last attempt was deferred, and not while a job runs', async () => {
    const deferred = `${ws}-deferred`;
    const fine = `${ws}-fine`;
    const busy = `${ws}-busy`;
    fetchAdStats.mockResolvedValueOnce({ status: 'deferred' }).mockResolvedValueOnce({ status: 'ok', ads: ADS })
      .mockResolvedValueOnce({ status: 'deferred' });
    await syncLiveStatus(deferred);
    await syncLiveStatus(fine);
    await syncLiveStatus(busy);
    fetchAdStats.mockClear();
    isWorkspaceJobRunning.mockImplementation((w: string) => w === busy);

    retryDeferredSync();
    await vi.waitFor(() => expect(fetchAdStats).toHaveBeenCalledTimes(1));
    expect(fetchAdStats).toHaveBeenCalledWith(deferred, expect.anything());
    await vi.waitFor(() => expect(getSyncState(deferred).sync_status).toBe('ok'));
  });
});
