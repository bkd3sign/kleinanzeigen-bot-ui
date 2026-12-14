import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { fetchAdStats, schedulePriceSuggestions } = vi.hoisted(() => ({ fetchAdStats: vi.fn(), schedulePriceSuggestions: vi.fn() }));
vi.mock('@/lib/stats/stats-fetcher', () => ({ fetchAdStats }));
vi.mock('@/lib/stats/price-suggestions', () => ({ schedulePriceSuggestions }));

import { syncKaState, getAttempt, isSyncing, clearKaRefusal, BACKOFF_MS, BACKOFF_STEPS_MS } from '../sync-flight';

const ADS = [{ id: 1 }] as never[];
let ws: string;
let counter = 0;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-26T12:00:00Z'));
  ws = `/tmp/sync-flight-${counter++}`;
  fetchAdStats.mockReset().mockResolvedValue({ status: 'ok', ads: ADS });
  schedulePriceSuggestions.mockReset();
});
afterEach(() => vi.useRealTimers());

describe('syncKaState', () => {
  it('lets a second caller (job sync + page request) join the running fetch', async () => {
    const mirror = vi.fn();
    const pending = Promise.withResolvers<unknown>();
    fetchAdStats.mockReturnValue(pending.promise);
    const job = syncKaState(ws, mirror);
    const page = syncKaState(ws, mirror);
    expect(isSyncing(ws)).toBe(true);
    pending.resolve({ status: 'ok', ads: ADS });
    expect(await job).toEqual({ status: 'ok', ads: ADS });
    expect(await page).toEqual({ status: 'ok', ads: ADS });
    expect(fetchAdStats).toHaveBeenCalledTimes(1);
    expect(mirror).toHaveBeenCalledTimes(1);
    expect(isSyncing(ws)).toBe(false);
  });

  it('mirrors the online ids only for a complete answer', async () => {
    const mirror = vi.fn();
    fetchAdStats.mockResolvedValue({ status: 'expired' });
    await syncKaState(ws, mirror);
    expect(mirror).not.toHaveBeenCalled();
    fetchAdStats.mockResolvedValue({ status: 'ok', ads: ADS });
    await syncKaState(ws, mirror);
    expect(mirror).toHaveBeenCalledWith(ws, ADS);
  });

  it('starts the background price run only after a complete answer', async () => {
    fetchAdStats.mockResolvedValue({ status: 'blocked' });
    await syncKaState(ws, vi.fn());
    expect(schedulePriceSuggestions).not.toHaveBeenCalled();
    fetchAdStats.mockResolvedValue({ status: 'ok', ads: ADS });
    await syncKaState(ws, vi.fn());
    expect(schedulePriceSuggestions).toHaveBeenCalledWith(ws);
  });

  it.each(['no-session', 'expired'] as const)('%s starts the one-hour backoff', async (status) => {
    fetchAdStats.mockResolvedValue({ status });
    await syncKaState(ws, vi.fn());
    expect(getAttempt(ws)).toEqual({ at: Date.now(), status, backoffUntil: Date.now() + BACKOFF_MS });
  });

  it('deferred sets no backoff', async () => {
    fetchAdStats.mockResolvedValue({ status: 'deferred' });
    await syncKaState(ws, vi.fn());
    expect(getAttempt(ws)).toEqual({ at: Date.now(), status: 'deferred', backoffUntil: 0 });
  });

  it('blocked backs off 5, then 15, then 60 min (and stays at 60)', async () => {
    expect(BACKOFF_STEPS_MS).toEqual([5 * 60_000, 15 * 60_000, 60 * 60_000]);
    fetchAdStats.mockResolvedValue({ status: 'blocked' });
    for (const step of [...BACKOFF_STEPS_MS, BACKOFF_STEPS_MS[2]]) {
      await syncKaState(ws, vi.fn());
      expect(getAttempt(ws)?.backoffUntil).toBe(Date.now() + step);
    }
  });

  it('a Retry-After longer than the step wins, a shorter one does not', async () => {
    fetchAdStats.mockResolvedValueOnce({ status: 'blocked', retryAfterMs: 30 * 60_000 });
    await syncKaState(ws, vi.fn());
    expect(getAttempt(ws)?.backoffUntil).toBe(Date.now() + 30 * 60_000);
    fetchAdStats.mockResolvedValueOnce({ status: 'blocked', retryAfterMs: 1000 });
    await syncKaState(ws, vi.fn());
    expect(getAttempt(ws)?.backoffUntil).toBe(Date.now() + BACKOFF_STEPS_MS[1]);
  });

  it('ok resets the step', async () => {
    fetchAdStats.mockResolvedValueOnce({ status: 'blocked' }).mockResolvedValueOnce({ status: 'blocked' });
    await syncKaState(ws, vi.fn());
    await syncKaState(ws, vi.fn());
    fetchAdStats.mockResolvedValueOnce({ status: 'ok', ads: ADS }).mockResolvedValueOnce({ status: 'blocked' });
    await syncKaState(ws, vi.fn());
    await syncKaState(ws, vi.fn());
    expect(getAttempt(ws)?.backoffUntil).toBe(Date.now() + BACKOFF_STEPS_MS[0]);
  });

  it('clearKaRefusal ends the running blocked backoff but keeps the refusal streak', async () => {
    fetchAdStats.mockResolvedValue({ status: 'blocked' });
    await syncKaState(ws, vi.fn());
    clearKaRefusal(ws); // a www request was answered with JSON again, the ad list is still refused
    expect(getAttempt(ws)).toMatchObject({ status: 'blocked', backoffUntil: 0 });
    await syncKaState(ws, vi.fn());
    expect(getAttempt(ws)?.backoffUntil).toBe(Date.now() + BACKOFF_STEPS_MS[1]);
  });

  it('clearKaRefusal leaves a dead-session backoff alone', async () => {
    fetchAdStats.mockResolvedValue({ status: 'expired' });
    await syncKaState(ws, vi.fn());
    clearKaRefusal(ws);
    expect(getAttempt(ws)?.backoffUntil).toBe(Date.now() + BACKOFF_MS);
  });

  it('hands the browser port of an in-job sync to the fetch', async () => {
    await syncKaState(ws, vi.fn(), { browserPort: 9444 });
    expect(fetchAdStats).toHaveBeenCalledWith(ws, { browserPort: 9444 });
  });

  it('an in-job sync with a port does not silently join a portless run: it queues its own behind it', async () => {
    const pending = Promise.withResolvers<unknown>();
    fetchAdStats.mockReturnValueOnce(pending.promise);
    const portless = syncKaState(ws, vi.fn());
    const inJob = syncKaState(ws, vi.fn(), { browserPort: 9444 });
    pending.resolve({ status: 'deferred' });
    await portless;
    expect(await inJob).toEqual({ status: 'ok', ads: ADS });
    expect(fetchAdStats).toHaveBeenCalledTimes(2);
    expect(fetchAdStats).toHaveBeenLastCalledWith(ws, { browserPort: 9444 });
  });

  it('a successful sync (e.g. of a bot job) ends an earlier backoff', async () => {
    fetchAdStats.mockResolvedValueOnce({ status: 'blocked' });
    await syncKaState(ws, vi.fn());
    await syncKaState(ws, vi.fn());
    expect(getAttempt(ws)).toMatchObject({ status: 'ok', backoffUntil: 0 });
  });

  it('records an unreachable Kleinanzeigen without a backoff', async () => {
    fetchAdStats.mockResolvedValue({ status: 'unreachable' });
    await syncKaState(ws, vi.fn());
    expect(getAttempt(ws)).toMatchObject({ status: 'unreachable', backoffUntil: 0 });
  });

  it('frees the slot and records unreachable when the sync throws', async () => {
    fetchAdStats.mockRejectedValueOnce(new Error('disk full'));
    await expect(syncKaState(ws, vi.fn())).rejects.toThrow('disk full');
    expect(isSyncing(ws)).toBe(false);
    expect(getAttempt(ws)?.status).toBe('unreachable');
  });

  it('records a mirror exception as unreachable and still frees the slot', async () => {
    const mirror = vi.fn(() => { throw new Error('yaml write failed'); });
    await expect(syncKaState(ws, mirror)).rejects.toThrow('yaml write failed');
    expect(isSyncing(ws)).toBe(false);
    expect(getAttempt(ws)?.status).toBe('unreachable');
  });
});

describe('syncKaState with fresh', () => {
  const OLD = [{ id: 1, state: 'active' }] as never[];
  const NEW = [{ id: 1, state: 'paused' }] as never[];

  it('waits for a fetch that started before the action, then asks again and ends with the new state', async () => {
    const old = Promise.withResolvers<unknown>();
    fetchAdStats.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ status: 'ok', ads: NEW });
    const written: unknown[] = [];
    const mirror = (_ws: string, ads: unknown) => { written.push(ads); };

    const pageSync = syncKaState(ws, mirror); // started before the reserve action
    const postRun = syncKaState(ws, mirror, { fresh: true }); // job end
    expect(fetchAdStats).toHaveBeenCalledTimes(1); // must not join, must not start in parallel

    old.resolve({ status: 'ok', ads: OLD });
    await pageSync;
    expect(await postRun).toEqual({ status: 'ok', ads: NEW });
    expect(fetchAdStats).toHaveBeenCalledTimes(2);
    expect(written).toEqual([OLD, NEW]); // the new state is written last
  });

  it('lets a page request during the second run join it', async () => {
    const old = Promise.withResolvers<unknown>();
    const second = Promise.withResolvers<unknown>();
    fetchAdStats.mockReturnValueOnce(old.promise).mockReturnValueOnce(second.promise);
    const first = syncKaState(ws, vi.fn());
    const postRun = syncKaState(ws, vi.fn(), { fresh: true });
    old.resolve({ status: 'ok', ads: OLD });
    await first;
    await vi.waitFor(() => expect(fetchAdStats).toHaveBeenCalledTimes(2)); // the queued fresh run has started
    const page = syncKaState(ws, vi.fn());
    second.resolve({ status: 'ok', ads: NEW });
    expect(await page).toEqual({ status: 'ok', ads: NEW });
    await postRun;
    expect(fetchAdStats).toHaveBeenCalledTimes(2);
  });

  it('starts at once when nothing runs, and two fresh callers share one new fetch', async () => {
    await syncKaState(ws, vi.fn(), { fresh: true });
    expect(fetchAdStats).toHaveBeenCalledTimes(1);
    const old = Promise.withResolvers<unknown>();
    fetchAdStats.mockReturnValueOnce(old.promise);
    const running = syncKaState(ws, vi.fn());
    const a = syncKaState(ws, vi.fn(), { fresh: true });
    const b = syncKaState(ws, vi.fn(), { fresh: true });
    old.resolve({ status: 'ok', ads: OLD });
    await Promise.all([running, a, b]);
    expect(fetchAdStats).toHaveBeenCalledTimes(3);
  });

  it('a fresh caller during the already started fresh run queues a third fetch behind it', async () => {
    const first = Promise.withResolvers<unknown>();
    const second = Promise.withResolvers<unknown>();
    fetchAdStats.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockResolvedValueOnce({ status: 'ok', ads: NEW });
    const running = syncKaState(ws, vi.fn());
    const freshA = syncKaState(ws, vi.fn(), { fresh: true });
    first.resolve({ status: 'ok', ads: OLD });
    await running;
    await vi.waitFor(() => expect(fetchAdStats).toHaveBeenCalledTimes(2)); // fresh run A is running
    const freshB = syncKaState(ws, vi.fn(), { fresh: true });
    expect(fetchAdStats).toHaveBeenCalledTimes(2); // B waits for A, it is not handed A's answer
    second.resolve({ status: 'ok', ads: OLD });
    await freshA;
    expect(await freshB).toEqual({ status: 'ok', ads: NEW });
    expect(fetchAdStats).toHaveBeenCalledTimes(3);
  });
});
