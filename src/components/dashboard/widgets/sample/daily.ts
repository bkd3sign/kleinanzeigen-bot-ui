// Sample history for cards that draw the daily figures before the sync has stored any: 30 days of views, watchlist and
// replies with a weekly rhythm, ending today. Deterministic and relative to the moment of the call.
import { addDays, dayKey, weekdayIndex, type DailySeries, type DailyTotal } from '../sdk';

const DAYS = 30;
/** Views added on top of the base per weekday, Monday first: the weekend is busiest. */
const WEEKDAY_VIEWS = [4, 0, -6, 2, 12, 34, 26] as const;

/** One total per day, oldest first, ending with the day of `now` (epoch ms). */
export function sampleDailyTotals(now: number): DailyTotal[] {
  const last = dayKey(new Date(now));
  return Array.from({ length: DAYS }, (_, i) => {
    const date = addDays(last, i - (DAYS - 1));
    return {
      date,
      views: Math.round(96 + WEEKDAY_VIEWS[weekdayIndex(date)] + 14 * Math.sin(i / 2.3) + i * 0.8),
      watchlist: 180 + i * 2 + Math.round(5 * Math.sin(i / 3)),
      replies: 3 + ((i * 7) % 5),
    };
  });
}

/** The same days as the `ad-stats/daily` view answers them: one value per day, every day recorded. */
export function sampleDailySeries(now: number): DailySeries {
  const totals = sampleDailyTotals(now);
  const sum = (pick: (d: DailyTotal) => number) => totals.reduce((acc, d) => acc + pick(d), 0);
  return {
    start: totals[0].date,
    views: totals.map((d) => d.views),
    watchlist: totals.map((d) => d.watchlist),
    replies: totals.map((d) => d.replies),
    totalViews: sum((d) => d.views),
    totalWatchlist: sum((d) => d.watchlist),
    totalReplies: sum((d) => d.replies),
    recorded: totals.map(() => true),
    mergedFrom: totals.map(() => null),
  };
}
