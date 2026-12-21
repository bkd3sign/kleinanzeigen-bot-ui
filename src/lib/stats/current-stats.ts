import { RECENT_HISTORY } from '@/lib/store/recent-history';
import type { AdStatsRecord, CurrentStats, StatsFile } from '@/types/stats';

const flatStats = new WeakMap<StatsFile, CurrentStats>();

/** The stats file's current values (what `GET /api/stats` returns), cached per loaded file. */
export function currentStats(stats: StatsFile): CurrentStats {
  let flat = flatStats.get(stats);
  if (!flat) {
    flat = {
      last_updated: stats.last_updated,
      ads: Object.fromEntries(Object.entries(stats.ads ?? {}).map(([id, record]) => {
        // Views gained since the previous recorded day; the history itself never leaves the server. A stats file read from the
        // dataset hands over just the last recorded days (`RECENT_HISTORY`); a plain object carries its whole history.
        const history = (record as unknown as Record<symbol, AdStatsRecord['history'] | undefined>)[RECENT_HISTORY] ?? record.history;
        const days = history ? Object.keys(history).sort() : [];
        let views_delta_1d: number | undefined;
        if (days.length >= 2) {
          const last = history[days[days.length - 1]];
          const prev = history[days[days.length - 2]];
          if (last && prev && prev.views != null) views_delta_1d = (last.views ?? 0) - prev.views;
        }
        // Fresh interest: any growth of views, watchlist or replies within the last 7 recorded days
        let activity_last_7d: boolean | undefined;
        if (days.length >= 2) {
          const base = history[days[Math.max(0, days.length - 8)]];
          const last = history[days[days.length - 1]];
          activity_last_7d = !!base && !!last && (
            (last.views ?? 0) > (base.views ?? 0)
            || (last.watchlist ?? 0) > (base.watchlist ?? 0)
            || (last.replies ?? 0) > (base.replies ?? 0)
          );
        }
        const enriched = {
          ...record.current,
          ...(views_delta_1d === undefined ? {} : { views_delta_1d }),
          ...(activity_last_7d === undefined ? {} : { activity_last_7d }),
          ...(record.price_suggestion ? { price_suggestion: record.price_suggestion } : {}),
        };
        return [id, enriched];
      })),
    };
    flatStats.set(stats, flat);
  }
  return flat;
}
