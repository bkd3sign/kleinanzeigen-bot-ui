import { describe, it, expect } from 'vitest';
import type { StatsResponse } from '@/types/stats';
import { dailySeries, hasTrend, DAILY_WINDOW_DAYS } from '../daily-series';

const now = new Date(2026, 11, 13, 12).getTime();

const stats = (daily: { date: string; views: number; watchlist: number; replies: number }[]): StatsResponse => ({
  last_updated: '2026-12-13T10:00:00Z',
  syncing: false,
  sync_status: 'ok',
  ads: {},
  daily,
});

describe('dailySeries', () => {
  it('fills every day of the window, zeros on days without data', () => {
    const s = dailySeries(stats([
      { date: '2026-12-11', views: 5, watchlist: 1, replies: 0 },
      { date: '2026-12-13', views: 3, watchlist: 0, replies: 2 },
    ]), 5, now);
    expect(s.start).toBe('2026-12-09');
    expect(s.views).toEqual([0, 0, 5, 0, 3]);
    expect(s.watchlist).toEqual([0, 0, 1, 0, 0]);
    expect(s.replies).toEqual([0, 0, 0, 0, 2]);
    expect(s.totalViews).toBe(8);
    expect(s.totalWatchlist).toBe(1);
    expect(s.totalReplies).toBe(2);
  });

  it('ignores days outside the window', () => {
    const s = dailySeries(stats([{ date: '2026-11-01', views: 99, watchlist: 9, replies: 9 }]), DAILY_WINDOW_DAYS, now);
    expect(s.totalViews).toBe(0);
    expect(s.views).toHaveLength(DAILY_WINDOW_DAYS);
  });

  it('returns an empty series without stats data', () => {
    const s = dailySeries(undefined, 30, now);
    expect(s.views.every((v) => v === 0)).toBe(true);
    expect(s.totalReplies).toBe(0);
  });
});

describe('hasTrend', () => {
  it('needs at least two days with data', () => {
    expect(hasTrend(dailySeries(undefined, 30, now))).toBe(false);
    expect(hasTrend(dailySeries(stats([{ date: '2026-12-13', views: 5, watchlist: 0, replies: 0 }]), 30, now))).toBe(false);
    expect(hasTrend(dailySeries(stats([
      { date: '2026-12-12', views: 5, watchlist: 0, replies: 0 },
      { date: '2026-12-13', views: 5, watchlist: 0, replies: 0 },
    ]), 30, now))).toBe(true);
  });
});
