import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdStatsEntry, CurrentStats } from '@/types/stats';
import { ad } from './fixtures';
import { statsSums } from '../stats-sums';

const entry = (views: number, watchlist: number, replies: number, activated_at: string | null = null): AdStatsEntry =>
  ({ state: 'active', views, watchlist, replies, expires_at: null, activated_at });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-13T12:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('statsSums', () => {
  const stats: CurrentStats = {
    last_updated: '2026-12-13T08:00:00.000Z',
    ads: { 1: entry(100, 10, 2, '01.12.2026'), 2: entry(50, 5, 0), 4: entry(7, 1, 1, '10.12.2026') },
  };

  it('adds up the figures of the ads that have stats and skips the others', () => {
    const ads = [ad({ id: 1 }), ad({ id: 2 }), ad({ id: 3 }), ad({ file: 'draft.yaml' })];
    const sums = statsSums(ads, stats);
    expect([sums.synced, sums.views, sums.watchlist, sums.replies, sums.adsWithReplies]).toEqual([2, 150, 15, 2, 1]);
    expect(sums.entries.map((e) => e.ad.id)).toEqual([1, 2]);
  });

  it('pairs days online with the views of the ads that have an activation date only', () => {
    const sums = statsSums([ad({ id: 1 }), ad({ id: 2 }), ad({ id: 4 })], stats);
    expect(sums.daysOnlineSum).toBe(12 + 3);
    expect(sums.viewsWithDays).toBe(100 + 7);
  });

  it('is all zero without stats', () => {
    const sums = statsSums([ad({ id: 1 })], undefined);
    expect([sums.synced, sums.views, sums.watchlist, sums.replies, sums.entries.length]).toEqual([0, 0, 0, 0, 0]);
  });
});
