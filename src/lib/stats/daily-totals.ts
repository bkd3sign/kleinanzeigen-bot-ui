import type { DailyTotal, StatsFile } from '@/types/stats';

/**
 * Per-day totals over all ads from the per-ad history. Views and replies are cumulative counters on Kleinanzeigen,
 * so a day's value is the gain since the ad's previous recorded day (a counter that dropped, e.g. after a repost,
 * counts as 0). Watchlist entries are a stock: the sum over the ads recorded that day. An ad's first recorded day has no
 * baseline and adds no gain; days where no ad has a baseline are left out.
 */
export function dailyTotals(stats: StatsFile): DailyTotal[] {
  const byDate = new Map<string, DailyTotal>();
  const withBaseline = new Set<string>();

  for (const record of Object.values(stats.ads ?? {})) {
    const history = record.history;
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
