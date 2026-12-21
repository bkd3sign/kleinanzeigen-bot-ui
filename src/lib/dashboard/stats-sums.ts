import { statsFor } from '@/lib/ads/status';
import { daysOnline } from '@/lib/dashboard/days-online';
import type { AdListItem } from '@/types/ad';
import type { AdStatsEntry, CurrentStats } from '@/types/stats';

export interface StatsSums<T> {
  /** Ads that have a synced stats entry, with that entry. */
  entries: Array<{ ad: T; stats: AdStatsEntry }>;
  /** Number of ads with a synced entry. */
  synced: number;
  views: number;
  watchlist: number;
  replies: number;
  /** Ads with at least one reply. */
  adsWithReplies: number;
  /** Days online and views over the ads that have an activation date: numerator and denominator of a per-day average. */
  daysOnlineSum: number;
  viewsWithDays: number;
}

/** The per-ad figures of the ads that have stats, summed: the one place the dashboard cards add them up. */
export function statsSums<T extends Pick<AdListItem, 'id'>>(ads: readonly T[], statsData: CurrentStats | undefined): StatsSums<T> {
  const sums: StatsSums<T> = { entries: [], synced: 0, views: 0, watchlist: 0, replies: 0, adsWithReplies: 0, daysOnlineSum: 0, viewsWithDays: 0 };
  for (const ad of ads) {
    const stats = statsFor(ad, statsData);
    if (!stats) continue;
    sums.entries.push({ ad, stats });
    sums.synced += 1;
    sums.views += stats.views;
    sums.watchlist += stats.watchlist;
    sums.replies += stats.replies;
    if (stats.replies > 0) sums.adsWithReplies += 1;
    const days = daysOnline(stats.activated_at);
    if (days !== null) {
      sums.daysOnlineSum += days;
      sums.viewsWithDays += stats.views;
    }
  }
  return sums;
}
