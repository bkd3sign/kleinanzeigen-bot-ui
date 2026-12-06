import { describe, it, expect } from 'vitest';
import { dailyTotals } from '../daily-totals';
import type { AdStatsHistoryEntry, StatsFile } from '@/types/stats';

const h = (views: number, watchlist = 0, replies = 0): AdStatsHistoryEntry => ({ views, watchlist, replies, state: 'active', expires_at: null });
const file = (histories: Record<string, Record<string, AdStatsHistoryEntry>>): StatsFile => ({
  last_updated: '',
  ads: Object.fromEntries(Object.entries(histories).map(([id, history]) => [id, { current: { ...h(0), activated_at: null }, history }])),
});

describe('dailyTotals', () => {
  it('is empty without ads or with a single recorded day per ad', () => {
    expect(dailyTotals(file({}))).toEqual([]);
    expect(dailyTotals(file({ 1: { '2026-12-01': h(5) } }))).toEqual([]);
  });

  it('turns cumulative views and replies into per-day gains summed over ads', () => {
    const out = dailyTotals(file({
      1: { '2026-12-01': h(10, 1, 0), '2026-12-02': h(14, 2, 1), '2026-12-03': h(20, 2, 1) },
      2: { '2026-12-01': h(0, 0, 0), '2026-12-02': h(3, 1, 0), '2026-12-03': h(4, 1, 2) },
    }));
    expect(out).toEqual([
      { date: '2026-12-02', views: 7, watchlist: 3, replies: 1 },
      { date: '2026-12-03', views: 7, watchlist: 3, replies: 2 },
    ]);
  });

  it('counts a counter that dropped as 0 and attributes a gap to the later day', () => {
    const out = dailyTotals(file({ 1: { '2026-12-01': h(50), '2026-12-02': h(2), '2026-12-05': h(9) } }));
    expect(out.map((d) => [d.date, d.views])).toEqual([['2026-12-02', 0], ['2026-12-05', 7]]);
  });

  it('keeps a day recorded only for a newly seen ad out of the result', () => {
    const out = dailyTotals(file({ 1: { '2026-12-03': h(5) }, 2: { '2026-12-02': h(1), '2026-12-03': h(4) } }));
    expect(out).toEqual([{ date: '2026-12-03', views: 3, watchlist: 0, replies: 0 }]);
  });

  it('ignores an ad whose history is not an object', () => {
    const stats = file({});
    stats.ads['9'] = { current: { ...h(0), activated_at: null }, history: [] as unknown as Record<string, AdStatsHistoryEntry> };
    expect(dailyTotals(stats)).toEqual([]);
  });
});
