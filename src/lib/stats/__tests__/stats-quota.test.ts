import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { KaAdsResult } from '@/lib/ka/management-api';

const { fetchKaAds } = vi.hoisted(() => ({ fetchKaAds: vi.fn<() => Promise<KaAdsResult>>() }));
vi.mock('@/lib/ka/management-api', () => ({ fetchKaAds, loadSessionUserId: () => null }));

import { fetchAdStats, loadStats } from '../stats-fetcher';
import { seedAdStats } from '@/lib/store/__tests__/seed';

let ws: string;
const ad = { id: 1, title: 'A', price: '', category: '', viewCount: 1, watchCount: 0, replies: 0, imageCount: 0, state: 'active' };
const quota = { buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 48, liveAds: 50 }], fetched_at: '2026-11-26T10:00:00.000Z' };

beforeEach(() => {
  ws = fs.mkdtempSync(path.join(os.tmpdir(), 'stats-quota-'));
  fetchKaAds.mockReset();
});
afterEach(() => fs.rmSync(ws, { recursive: true, force: true }));

describe('quota in its own dataset', () => {
  it('stores the quota of the sync next to the ads', async () => {
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [ad], quota });
    await fetchAdStats(ws);
    const file = JSON.parse(fs.readFileSync(path.join(ws, '.data', 'quota', 'current.json'), 'utf-8')).value;
    expect(file).toEqual(quota);
    expect(JSON.parse(fs.readFileSync(path.join(ws, '.data', 'ad-stats', 'current.json'), 'utf-8')).value).not.toHaveProperty('quota');
    expect(loadStats(ws).quota).toEqual(quota);
  });

  it('keeps the last known quota when a sync response carries none', async () => {
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [ad], quota });
    await fetchAdStats(ws);
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [ad] });
    await fetchAdStats(ws);
    expect(loadStats(ws).quota).toEqual(quota);
  });

  it('replaces the quota on the next sync', async () => {
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [ad], quota });
    await fetchAdStats(ws);
    const next = { buckets: [{ bucket: 'CONSUMER_GOODS', newAds: 49, liveAds: 51 }], fetched_at: '2026-11-26T11:00:00.000Z' };
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [ad], quota: next });
    await fetchAdStats(ws);
    expect(loadStats(ws).quota).toEqual(next);
  });

  it('stores the quota of an empty list without dropping the known ad stats', async () => {
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [ad] });
    await fetchAdStats(ws);
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [], quota });
    await fetchAdStats(ws);
    const stats = loadStats(ws);
    expect(stats.quota).toEqual(quota);
    expect(Object.keys(stats.ads)).toEqual(['1']);
  });

  it('reads an old stats file without quota', () => {
    seedAdStats(ws, { last_updated: '2026-11-01T00:00:00Z', ads: {} });
    const stats = loadStats(ws);
    expect(stats.quota).toBeUndefined();
    expect(stats.last_updated).toBe('2026-11-01T00:00:00Z');
  });
  it('does not touch the stored state when the sync failed', async () => {
    fetchKaAds.mockResolvedValue({ status: 'expired' });
    await fetchAdStats(ws);
    expect(fs.existsSync(path.join(ws, '.data', 'ad-stats'))).toBe(false);
  });
});

describe('ka_order in the ad-stats state', () => {
  it('numbers ads in Kleinanzeigen listing order and resets on the next sync', async () => {
    const first = { ...ad, id: 11 }, second = { ...ad, id: 22, title: 'B' }, third = { ...ad, id: 33, title: 'C' };
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [first, second, third] });
    await fetchAdStats(ws);
    let stats = loadStats(ws);
    expect(stats.ads['11'].current.ka_order).toBe(0);
    expect(stats.ads['22'].current.ka_order).toBe(1);
    expect(stats.ads['33'].current.ka_order).toBe(2);

    // Next sync in a different order: the indices follow the new listing, dropped ads lose theirs
    fetchKaAds.mockResolvedValue({ status: 'ok', ads: [second, third] });
    await fetchAdStats(ws);
    stats = loadStats(ws);
    expect(Object.keys(stats.ads)).toEqual(['22', '33']);
    expect(stats.ads['22'].current.ka_order).toBe(0);
    expect(stats.ads['33'].current.ka_order).toBe(1);
  });
});
