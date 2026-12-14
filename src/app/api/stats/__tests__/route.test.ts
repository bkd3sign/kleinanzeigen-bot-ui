import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import { ApiError } from '@/lib/security/validation';

const { currentUser, syncLiveStatus, getSyncState, reevaluateQuota } = vi.hoisted(() => ({
  currentUser: { id: 'u1', workspace: '', unauthenticated: false },
  syncLiveStatus: vi.fn(),
  reevaluateQuota: vi.fn(),
  getSyncState: vi.fn(),
}));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => {
    if (currentUser.unauthenticated) throw new ApiError(401, 'Not authenticated');
    return { id: currentUser.id, email: 'u1@example.com', role: 'admin', display_name: 'U1', workspace: currentUser.workspace };
  },
}));
vi.mock('@/lib/stats/live-sync', () => ({ syncLiveStatus, getSyncState }));
vi.mock('@/lib/publish-throttle/runtime', () => ({ reevaluateQuota }));

import { GET } from '../route';
import { POST } from '../refresh/route';

let ws: string;
const entry = (views: number) => ({ views, watchlist: 1, replies: 0, state: 'active', expires_at: '1.12.2026', activated_at: null });

function writeStats(lastUpdated: string): void {
  fs.writeFileSync(path.join(ws, '.ad-stats.json'), JSON.stringify({
    last_updated: lastUpdated,
    ads: { 101: { current: entry(7), history: { '2026-11-25': entry(5) } } },
  }));
}

const get = () => GET(new NextRequest('http://localhost/api/stats'));
const post = () => POST(new NextRequest('http://localhost/api/stats/refresh', { method: 'POST' }));

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'stats-route-'));
  currentUser.workspace = ws;
  currentUser.unauthenticated = false;
  syncLiveStatus.mockReset().mockResolvedValue({ status: 'ok', ads: 1 });
  reevaluateQuota.mockReset();
  getSyncState.mockReset().mockReturnValue({ syncing: false, sync_status: null });
});
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('GET /api/stats', () => {
  it('rejects an unauthenticated request without starting a sync', async () => {
    currentUser.unauthenticated = true;
    expect((await get()).status).toBe(401);
    expect(syncLiveStatus).not.toHaveBeenCalled();
  });

  it('returns the current values (no history) with the sync state', async () => {
    writeStats('2026-11-26T11:00:00.000Z');
    getSyncState.mockReturnValue({ syncing: true, sync_status: 'ok' });
    const body = await (await get()).json();
    expect(body).toEqual({
      last_updated: '2026-11-26T11:00:00.000Z',
      ads: { 101: entry(7) },
      daily: [],
      syncing: true,
      sync_status: 'ok',
    });
  });

  it('returns per-day totals aggregated over all ads, not the per-ad history', async () => {
    fs.writeFileSync(path.join(ws, '.ad-stats.json'), JSON.stringify({
      last_updated: '2026-11-27T11:00:00.000Z',
      ads: {
        101: { current: entry(9), history: { '2026-11-25': entry(5), '2026-11-26': entry(8), '2026-11-27': entry(9) } },
        102: { current: entry(3), history: { '2026-11-26': entry(1), '2026-11-27': entry(3) } },
      },
    }));
    const body = await (await get()).json();
    expect(body.daily).toEqual([
      { date: '2026-11-26', views: 3, watchlist: 2, replies: 0 },
      { date: '2026-11-27', views: 3, watchlist: 2, replies: 0 },
    ]);
    expect(body.ads[101]).not.toHaveProperty('history');
  });

  it('adds the server-computed one-day views delta, never the per-ad history', async () => {
    fs.writeFileSync(path.join(ws, '.ad-stats.json'), JSON.stringify({
      last_updated: '2026-11-27T11:00:00.000Z',
      ads: {
        101: { current: entry(9), history: { '2026-11-26': entry(8), '2026-11-27': entry(9) } },
        102: { current: entry(3), history: { '2026-11-27': entry(3) } },
      },
    }));
    const body = await (await get()).json();
    expect(body.ads[101].views_delta_1d).toBe(1); // 9 - 8
    expect(body.ads[102]).not.toHaveProperty('views_delta_1d'); // single recorded day
    expect(body.ads[101]).not.toHaveProperty('history');
    expect(body.ads[102]).not.toHaveProperty('history');
  });

  it('adds the server-computed weekly activity flag, false when nothing moved', async () => {
    fs.writeFileSync(path.join(ws, '.ad-stats.json'), JSON.stringify({
      last_updated: '2026-11-27T11:00:00.000Z',
      ads: {
        101: { current: entry(9), history: { '2026-11-20': entry(5), '2026-11-27': entry(9) } }, // views grew
        102: { current: entry(3), history: { '2026-11-20': entry(3), '2026-11-27': entry(3) } }, // nothing moved
        103: { current: entry(3), history: { '2026-11-27': entry(3) } }, // single recorded day: unknown
      },
    }));
    const body = await (await get()).json();
    expect(body.ads[101].activity_last_7d).toBe(true);
    expect(body.ads[102].activity_last_7d).toBe(false);
    expect(body.ads[103]).not.toHaveProperty('activity_last_7d');
  });

  it('starts the background sync for the workspace without waiting for it', async () => {
    writeStats('2026-11-01T00:00:00.000Z');
    const pending = new Promise(() => {});
    syncLiveStatus.mockReturnValue(pending); // never settles: the response must not depend on it
    const res = await get();
    expect(res.status).toBe(200);
    expect(syncLiveStatus).toHaveBeenCalledWith(ws);
    expect(syncLiveStatus.mock.calls[0]).toHaveLength(1); // not forced: the interval rules apply
  });

  it('answers an empty workspace and still asks for a first sync', async () => {
    const body = await (await get()).json();
    expect(body).toEqual({ last_updated: null, ads: {}, daily: [], syncing: false, sync_status: null });
    expect(syncLiveStatus).toHaveBeenCalledWith(ws);
  });

  it('survives a sync that rejects', async () => {
    syncLiveStatus.mockRejectedValue(new Error('boom'));
    expect((await get()).status).toBe(200);
  });

  it('re-evaluates a quota stop once the background sync is in', async () => {
    await get();
    await vi.waitFor(() => expect(reevaluateQuota).toHaveBeenCalledWith(ws));
  });

  it('returns the quota of the last sync, and leaves it out of an old file without one', async () => {
    writeStats('2026-11-26T10:00:00.000Z');
    expect(await (await get()).json()).not.toHaveProperty('quota');
    const quota = { buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 48, liveAds: 50 }], fetched_at: '2026-11-26T10:00:00.000Z' };
    const file = path.join(ws, '.ad-stats.json');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf-8')), quota }));
    expect((await (await get()).json()).quota).toEqual(quota);
  });
});

describe('POST /api/stats/refresh', () => {
  beforeEach(() => { currentUser.id = `refresh-${Math.random()}`; });

  it('rejects an unauthenticated request', async () => {
    currentUser.unauthenticated = true;
    expect((await post()).status).toBe(401);
    expect(syncLiveStatus).not.toHaveBeenCalled();
  });

  it('forces a sync and reports the outcome with the fresh state', async () => {
    writeStats('2026-11-26T12:00:00.000Z');
    getSyncState.mockReturnValue({ syncing: false, sync_status: 'ok' });
    const res = await post();
    expect(res.status).toBe(200);
    expect(syncLiveStatus).toHaveBeenCalledWith(ws, { force: true });
    expect(await res.json()).toEqual({
      outcome: { status: 'ok', ads: 1 },
      last_updated: '2026-11-26T12:00:00.000Z',
      syncing: false,
      sync_status: 'ok',
    });
  });

  it('re-evaluates a quota stop after the forced sync, before it answers', async () => {
    await post();
    expect(reevaluateQuota).toHaveBeenCalledWith(ws);
  });

  it('passes a failed outcome on so the page can say why', async () => {
    syncLiveStatus.mockResolvedValue({ status: 'expired' });
    getSyncState.mockReturnValue({ syncing: false, sync_status: 'expired' });
    const body = await (await post()).json();
    expect(body.outcome).toEqual({ status: 'expired' });
    expect(body.sync_status).toBe('expired');
  });

  it('answers a second refresh within a minute with 429', async () => {
    expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(429);
    expect(syncLiveStatus).toHaveBeenCalledTimes(1);
  });

  // The pause after a failed sync is per workspace too: accounts sharing one (single-user mode) must not each ask KA once a minute.
  it('limits per workspace: a second account of the same workspace waits too', async () => {
    expect((await post()).status).toBe(200);
    currentUser.id = `refresh-other-${Math.random()}`;
    expect((await post()).status).toBe(429);
  });

  it('does not limit other workspaces', async () => {
    expect((await post()).status).toBe(200);
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'stats-route-other-'));
    try {
      currentUser.workspace = other;
      expect((await post()).status).toBe(200);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });
});
