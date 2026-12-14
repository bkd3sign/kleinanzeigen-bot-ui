import { statsFor } from '@/lib/ads/status';
import { daysOnline } from '@/lib/dashboard/days-online';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';

export interface AgeInterestPoint {
  file: string;
  title: string;
  /** Whole days since activation (at least one). */
  daysOnline: number;
  replies: number;
  views: number;
  watchlist: number;
  /** Views, watchlist or replies grew within the last recorded week; absent without recorded history. */
  activeLast7d?: boolean;
}

/** An ad still draws interest: something grew within the last recorded week. Stock values alone never count. */
export function isWarm(p: AgeInterestPoint): boolean {
  return p.activeLast7d === true;
}

/** Cold from this age when the recorded history shows nothing moved for a week; unknown history is never cold. */
export function isCold(p: AgeInterestPoint, coldFromDays: number): boolean {
  return p.daysOnline >= coldFromDays && p.activeLast7d === false;
}

/** Online ads with a known activation date as age-against-replies points; ads without stats or activation are left out. */
export function ageInterestPoints(ads: readonly AdListItem[], statsData: StatsResponse | undefined, now: number = Date.now()): AgeInterestPoint[] {
  return ads.flatMap((ad) => {
    if (!ad.id) return [];
    const stats = statsFor(ad, statsData);
    const days = daysOnline(stats?.activated_at, now);
    if (!stats || days === null) return [];
    return [{ file: ad.file, title: ad.title, daysOnline: days, replies: stats.replies ?? 0, views: stats.views, watchlist: stats.watchlist, activeLast7d: stats.activity_last_7d }];
  });
}
