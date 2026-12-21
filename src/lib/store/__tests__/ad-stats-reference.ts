import type { AdStatsHistoryEntry, DailyTotal } from '@/types/stats';

/**
 * The per-day totals as they were computed from the former stats file (one history map per ad), kept here as the
 * reference the dataset views must agree with: gains of views and replies against the ad's previous recorded day
 * (a counter that dropped counts as 0), watchlist as the stock of that day, days without any baseline left out.
 */
export function referenceDailyTotals(histories: Record<string, Record<string, Partial<AdStatsHistoryEntry>>>): DailyTotal[] {
  const byDate = new Map<string, DailyTotal>();
  const withBaseline = new Set<string>();
  for (const history of Object.values(histories)) {
    if (!history || typeof history !== 'object' || Array.isArray(history)) continue;
    let prev: { views: number; replies: number } | null = null;
    for (const date of Object.keys(history).sort()) {
      const entry = history[date];
      let day = byDate.get(date);
      if (!day) {
        day = { date, views: 0, watchlist: 0, replies: 0 };
        byDate.set(date, day);
      }
      day.watchlist += entry.watchlist ?? 0;
      if (prev) {
        day.views += Math.max(0, (entry.views ?? 0) - prev.views);
        day.replies += Math.max(0, (entry.replies ?? 0) - prev.replies);
        withBaseline.add(date);
      }
      prev = { views: entry.views ?? 0, replies: entry.replies ?? 0 };
    }
  }
  return [...byDate.values()].filter((d) => withBaseline.has(d.date)).sort((a, b) => a.date.localeCompare(b.date));
}
