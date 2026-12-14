import type { DailyTotal, StatsResponse } from '@/types/stats';

/** Days the chart covers. */
export const DAILY_WINDOW_DAYS = 30;

export interface DailySeries {
  /** ISO date of the first covered day; the series has one entry per day since then (zeros on gaps). */
  start: string;
  views: number[];
  watchlist: number[];
  replies: number[];
  /** Sums over the covered days. */
  totalViews: number;
  totalWatchlist: number;
  totalReplies: number;
}

/** Local date of `index` days into the window as an ISO string (never UTC: the day would shift west of Greenwich). */
export function seriesDate(series: DailySeries, index: number): string {
  const [y, m, d] = series.start.split('-').map(Number);
  const date = new Date(y, m - 1, d + index);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** `days` days ending today: daily gains (zeros where no ad had a baseline) plus their sums. */
export function dailySeries(statsData: StatsResponse | undefined, days: number, now: number): DailySeries {
  const daily: DailyTotal[] = statsData?.daily ?? [];
  const byDate = new Map(daily.map((d) => [d.date, d]));
  const last = new Date(now);
  const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const views: number[] = [];
  const watchlist: number[] = [];
  const replies: number[] = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const day = new Date(last.getFullYear(), last.getMonth(), last.getDate() - i);
    const entry = byDate.get(key(day));
    views.push(entry?.views ?? 0);
    watchlist.push(entry?.watchlist ?? 0);
    replies.push(entry?.replies ?? 0);
  }
  return {
    start: key(new Date(last.getFullYear(), last.getMonth(), last.getDate() - days + 1)),
    views,
    watchlist,
    replies,
    totalViews: views.reduce((a, b) => a + b, 0),
    totalWatchlist: watchlist.reduce((a, b) => a + b, 0),
    totalReplies: replies.reduce((a, b) => a + b, 0),
  };
}

/** True when at least two days carry data: a single point is no trend. */
export function hasTrend(series: DailySeries): boolean {
  const withData = series.views.filter((v) => v > 0).length + series.replies.filter((v) => v > 0).length + series.watchlist.filter((v) => v > 0).length;
  return withData >= 2;
}
