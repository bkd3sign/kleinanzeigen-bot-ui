import { describe, it, expect } from 'vitest';
import type { StatsResponse } from '@/types/stats';
import { markOverpriced, percentile, priceViewsPoints } from '../price-views';
import { ad } from './fixtures';

describe('percentile', () => {
  it('interpolates linearly between ranks', () => {
    expect(percentile([1, 2, 3, 4, 5], 0.25)).toBe(2);
    expect(percentile([1, 2, 3, 4], 0.75)).toBe(3.25);
    expect(percentile([10, 20], 0.5)).toBe(15);
  });

  it('handles one value and an empty list', () => {
    expect(percentile([7], 0.75)).toBe(7);
    expect(percentile([], 0.5)).toBeNaN();
  });
});

describe('markOverpriced', () => {
  const item = (price: number, viewsPerDay: number) => ({ price, viewsPerDay });

  it('marks only expensive ads with few views and carries the price limit', () => {
    const { points, priceLimit } = markOverpriced([item(10, 9), item(20, 8), item(30, 7), item(40, 6), item(500, 0.1), item(480, 8)]);
    expect(points.map((r) => r.overpriced)).toEqual([false, false, false, false, true, false]);
    expect(priceLimit).toBe(370); // interpolated 75th percentile between 40 and 480
  });

  it('marks nothing for an empty list or a single ad', () => {
    expect(markOverpriced([]).points).toEqual([]);
    expect(markOverpriced([item(100, 0)]).points[0].overpriced).toBe(false);
    expect(markOverpriced([item(100, 0)]).priceLimit).toBeNull();
  });

  it('marks nothing when every price or every rate is equal', () => {
    expect(markOverpriced([item(50, 1), item(50, 2), item(50, 3)]).points.some((r) => r.overpriced)).toBe(false);
    expect(markOverpriced([item(10, 2), item(20, 2), item(30, 2)]).points.some((r) => r.overpriced)).toBe(false);
  });

  it('counts ties on the limits as inside', () => {
    const { points } = markOverpriced([item(10, 5), item(20, 4), item(30, 3), item(30, 1), item(30, 1)]);
    expect(points.filter((r) => r.overpriced)).toHaveLength(2);
  });
});

describe('priceViewsPoints', () => {
  const now = new Date(2026, 11, 11).getTime();
  const stats = (entries: Record<string, { views: number; activated_at: string | null }>): StatsResponse => ({
    last_updated: '2026-12-11T10:00:00Z',
    syncing: false,
    sync_status: 'ok',
    ads: Object.fromEntries(Object.entries(entries).map(([id, e]) => [id, { state: 'active', watchlist: 0, replies: 0, expires_at: null, ...e }])),
  });

  it('divides views by the days since activation', () => {
    const { points } = priceViewsPoints([ad({ id: 1, price: 100, file: 'ads/1.yaml' })], stats({ 1: { views: 50, activated_at: '1.12.2026' } }), now);
    expect(points).toHaveLength(1);
    expect(points[0].viewsPerDay).toBe(5);
  });

  it('counts at least one day', () => {
    const { points } = priceViewsPoints([ad({ id: 1, price: 100 })], stats({ 1: { views: 8, activated_at: '11.12.2026' } }), now);
    expect(points[0].viewsPerDay).toBe(8);
  });

  it('leaves out ads without stats, activation date, price, give-aways and drafts', () => {
    const ads = [
      ad({ id: 1, price: 10, file: 'ads/1.yaml' }),
      ad({ id: 2, price: 10, file: 'ads/2.yaml' }),
      ad({ id: 3, file: 'ads/3.yaml' }),
      ad({ id: 4, price: 10, price_type: 'GIVE_AWAY', file: 'ads/4.yaml' }),
      ad({ price: 10, file: 'ads/5.yaml' }),
      ad({ id: 6, price: 10, file: 'ads/6.yaml' }),
    ];
    const data = stats({
      1: { views: 5, activated_at: '1.12.2026' },
      2: { views: 5, activated_at: null },
      3: { views: 5, activated_at: '1.12.2026' },
      4: { views: 5, activated_at: '1.12.2026' },
    });
    expect(priceViewsPoints(ads, data, now).points.map((p) => p.file)).toEqual(['ads/1.yaml']);
    expect(priceViewsPoints(ads, undefined, now).points).toEqual([]);
  });
});
