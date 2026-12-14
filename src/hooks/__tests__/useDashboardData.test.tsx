import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ad } from '@/lib/dashboard/__tests__/fixtures';
import { countedAds } from '@/lib/dashboard/counted-ads';
import { weekPlan } from '@/lib/dashboard/week-plan';
import type { StatsResponse } from '@/types/stats';

const NOW = new Date(2026, 11, 9, 12).getTime();
const { mocks } = vi.hoisted(() => ({
  mocks: { ads: undefined as unknown, adsLoading: false, stats: undefined as unknown },
}));
vi.mock('@/hooks/useAds', () => ({ useAds: () => ({ data: mocks.ads, isLoading: mocks.adsLoading }) }));
vi.mock('@/hooks/useAdStats', () => ({ useAdStats: () => ({ data: mocks.stats }) }));
vi.mock('@/hooks/useNow', () => ({ useNow: () => NOW }));

import { useDashboardData } from '../useDashboardData';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let seen: ReturnType<typeof useDashboardData>;
function Probe() { seen = useDashboardData(); return null; }
const render = () => act(async () => { root.render(<Probe />); });

beforeEach(() => {
  mocks.ads = undefined;
  mocks.adsLoading = false;
  mocks.stats = undefined;
  root = createRoot(document.createElement('div'));
});
afterEach(async () => { await act(async () => { root.unmount(); }); });

describe('useDashboardData', () => {
  it('returns empty data before ads arrive', async () => {
    mocks.adsLoading = true;
    await render();
    expect(seen.isLoading).toBe(true);
    expect(seen.data.ads).toEqual([]);
    expect(seen.data.stats).toBeUndefined();
    expect(seen.data.counted).toEqual(countedAds([], undefined));
    expect(seen.data.plan).toEqual(weekPlan([], undefined, new Date(NOW)));
    expect(seen.data.adNames).toEqual({});
  });

  it('follows the loaded ads and stats', async () => {
    const ads = [ad({ id: 11, title: 'Sofa', file: 'ads/sofa.yaml' }), ad({ id: 12, title: 'Lampe', file: 'ads/lampe.yaml', active: false })];
    const stats: StatsResponse = { last_updated: '2026-12-09T10:00:00.000Z', ads: {}, syncing: false, sync_status: 'ok' };
    mocks.ads = { ads };
    mocks.stats = stats;
    await render();
    expect(seen.isLoading).toBe(false);
    expect(seen.data.ads).toBe(ads);
    expect(seen.data.stats).toBe(stats);
    expect(seen.data.counted).toEqual(countedAds(ads, stats));
    expect(seen.data.plan).toEqual(weekPlan(ads, stats, new Date(NOW)));
    expect(seen.data.adNames).toEqual({ 11: 'Sofa', 12: 'Lampe' });
  });

  it('skips ads without an id in the name map', async () => {
    mocks.ads = { ads: [ad({ title: 'Ohne ID' })] };
    await render();
    expect(seen.data.adNames).toEqual({});
  });
});
