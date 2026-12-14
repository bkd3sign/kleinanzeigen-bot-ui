import { describe, it, expect } from 'vitest';
import { adPerformance } from '../ad-performance';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';

const NOW = new Date(2026, 11, 13, 12, 0, 0).getTime();

const ad = (id: number, price?: number): AdListItem => ({
  id, title: `Anzeige ${id}`, price, active: true, type: 'OFFER', images: 1,
  repost_count: 0, price_reduction_count: 0, has_description: true, is_changed: false,
  is_orphaned: false, is_archived: false, file: `ad${id}.yaml`,
});

const stats = (entry: Record<string, unknown>): StatsResponse =>
  ({ last_updated: new Date(NOW - 3_600_000).toISOString(), ads: { ...entry } } as StatsResponse);

describe('adPerformance', () => {
  it('derives age and rates from the stats entry', () => {
    const data = stats({ '1': { state: 'active', views: 100, watchlist: 10, replies: 5, activated_at: '03.12.2026' } });
    const p = adPerformance(ad(1, 120), data, NOW);
    expect(p.days).toBe(10);
    expect(p.viewsPerDay).toBe(10);
    expect(p.replies).toBe(5);
    expect(p.watchRate).toBe(10);
    expect(p.replyRate).toBe(5);
  });

  it('is all null without stats', () => {
    const p = adPerformance(ad(9, 50), undefined, NOW);
    expect(p.days).toBeNull();
    expect(p.viewsPerDay).toBeNull();
    expect(p.watchRate).toBeNull();
    expect(p.replyRate).toBeNull();
    expect(p.recommended).toBeNull();
    expect(p.gap).toBeNull();
  });

  it('rates stay null without views', () => {
    const data = stats({ '1': { state: 'active', views: 0, watchlist: 3, replies: 1, activated_at: '03.12.2026' } });
    const p = adPerformance(ad(1), data, NOW);
    expect(p.viewsPerDay).toBe(0);
    expect(p.watchRate).toBeNull();
    expect(p.replyRate).toBeNull();
  });

  it('carries the recommendation and the gap with its tone', () => {
    const data = stats({
      '1': { state: 'active', views: 10, activated_at: '03.12.2026', price_suggestion: { recommended: 100, min: 80, max: 130, offers: 9, for_input: 'k', fetched_at: '2026-12-10T10:00:00Z' } },
    });
    const p = adPerformance(ad(1, 120), data, NOW);
    expect(p.recommended).toBe(100);
    expect(p.gap).toBe(20);
    expect(p.gapTone).toBe('red');
  });
  it('has no gap without a price', () => {
    const data = stats({
      '1': { state: 'active', views: 10, activated_at: '03.12.2026', price_suggestion: { recommended: 100, min: 80, max: 130, offers: 9, for_input: 'k', fetched_at: '2026-12-10T10:00:00Z' } },
    });
    const p = adPerformance(ad(1), data, NOW);
    expect(p.gap).toBeNull();
  });

  it('uses the reduced price for the gap while a reduction is running', () => {
    const data = stats({
      '1': { state: 'active', views: 10, activated_at: '03.12.2026', price_suggestion: { recommended: 100, min: 80, max: 130, offers: 9, for_input: 'k', fetched_at: '2026-12-10T10:00:00Z' } },
    });
    const reducing: AdListItem = {
      ...ad(1, 200),
      price_reduction_count: 2,
      auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 30, min_price: 80 },
    };
    // 200 − 2 × 30 = 140 listed, 140 vs. 100 recommended = +40 %
    const p = adPerformance(reducing, data, NOW);
    expect(p.gap).toBe(40);
  });
});
