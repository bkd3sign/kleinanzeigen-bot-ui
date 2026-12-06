import type { AdStatsEntry, StatsFile } from '@/types/stats';

/** The stats file as the online check reads it: only the current entry of each ad, no history. */
export interface CurrentStats {
  last_updated?: string | null;
  ads: Record<string, AdStatsEntry>;
}

const flatStats = new WeakMap<StatsFile, CurrentStats>();

/** The stats file's current values (what `GET /api/stats` returns), cached per loaded file. */
export function currentStats(stats: StatsFile): CurrentStats {
  let flat = flatStats.get(stats);
  if (!flat) {
    flat = { last_updated: stats.last_updated, ads: Object.fromEntries(Object.entries(stats.ads ?? {}).map(([id, record]) => [id, record.current])) };
    flatStats.set(stats, flat);
  }
  return flat;
}
