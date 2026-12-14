import { getCurrentPrice } from '@/lib/ads/pricing';
import { statsFor } from '@/lib/ads/status';
import { daysOnline } from '@/lib/dashboard/days-online';
import { gapTone, priceGapPercent, type GapTone } from '@/lib/dashboard/price-gap';
import type { AdListItem } from '@/types/ad';
import type { AdStatsEntry } from '@/types/stats';

/** Anything with the ad stats map: the full `StatsResponse` or the table's `StatsMap`. */
export type AdStatsData = { last_updated?: string | null; ads: Record<string, AdStatsEntry> };

/** Performance figures of one ad against Kleinanzeigen, shared by the ads table and the stats widget. */
export interface AdPerformance {
  /** Whole days since activation; null without a parseable activation date. */
  days: number | null;
  /** Views per day online; null without days. */
  viewsPerDay: number | null;
  /** Messages received in total. */
  replies: number;
  /** Watchlist share of the views in percent; null without views. */
  watchRate: number | null;
  /** Message share of the views in percent; null without views. */
  replyRate: number | null;
  /** Kleinanzeigen's recommended price; null without a stored suggestion. */
  recommended: number | null;
  /** Percent of the price above the recommendation; null without a usable pair. */
  gap: number | null;
  gapTone: GapTone;
}

/**
 * Performance per online day for one ad. Stock values (views, watchlist, replies) come from the
 * stats entry; the rates divide them by views, the age by the activation date. An ad without
 * stats yields all-null figures (the caller shows "–").
 */
export function adPerformance(ad: AdListItem, statsData: AdStatsData | undefined, now: number = Date.now()): AdPerformance {
  const stats = statsFor(ad, statsData);
  const days = daysOnline(stats?.activated_at, now);
  const views = stats?.views ?? 0;
  // The effective price after applied reductions, the figure the price column and the widget show
  const price = getCurrentPrice(ad) ?? ad.price ?? null;
  const gap = stats?.price_suggestion && price ? priceGapPercent(price, stats.price_suggestion.recommended) : null;
  return {
    days,
    viewsPerDay: days === null ? null : views / days,
    replies: stats?.replies ?? 0,
    watchRate: views > 0 ? ((stats?.watchlist ?? 0) / views) * 100 : null,
    replyRate: views > 0 ? (repliesOf(stats) / views) * 100 : null,
    recommended: stats?.price_suggestion?.recommended ?? null,
    gap,
    gapTone: gap !== null ? gapTone(gap) : 'green',
  };
}

const repliesOf = (stats: AdStatsEntry | undefined): number => stats?.replies ?? 0;
