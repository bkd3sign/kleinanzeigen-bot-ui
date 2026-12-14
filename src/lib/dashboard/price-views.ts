import { statsFor } from '@/lib/ads/status';
import { daysOnline } from '@/lib/dashboard/days-online';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';

export interface PriceViewsPoint {
  file: string;
  title: string;
  price: number;
  /** Views divided by the days since activation (at least one day). */
  viewsPerDay: number;
  views: number;
  /** Expensive and barely seen: price at or above the 75th and views per day at or below the 25th percentile. */
  overpriced: boolean;
}

/** Percentile `p` (0–1) of an ascending list by linear interpolation; NaN for an empty list. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const pos = Math.min(Math.max(p, 0), 1) * (sorted.length - 1);
  const low = Math.floor(pos);
  const high = Math.ceil(pos);
  return sorted[low] + (sorted[high] - sorted[low]) * (pos - low);
}

const ascending = (values: readonly number[]) => [...values].sort((a, b) => a - b);

/**
 * Marks the points that are expensive and barely seen. Without spread in the prices or in the views per day
 * (one ad, all equal) nothing stands out, so no point is marked. `priceLimit` carries the 75th price percentile
 * so the chart can draw the zone where red points sit.
 */
export function markOverpriced<T extends { price: number; viewsPerDay: number }>(items: readonly T[]): { points: Array<T & { overpriced: boolean }>; priceLimit: number | null } {
  const prices = ascending(items.map((i) => i.price));
  const rates = ascending(items.map((i) => i.viewsPerDay));
  const spread = items.length > 1 && prices[0] !== prices[prices.length - 1] && rates[0] !== rates[rates.length - 1];
  const priceLimit = spread ? percentile(prices, 0.75) : null;
  return { points: items.map((i) => ({ ...i, overpriced: spread && i.price >= priceLimit! && i.viewsPerDay <= percentile(rates, 0.25) })), priceLimit };
}

/**
 * Online ads with a price and stats (activation date known) as price/views-per-day points. Ads without stats, without a
 * price, give-aways and drafts are left out.
 */
export function priceViewsPoints(ads: readonly AdListItem[], statsData: StatsResponse | undefined, now: number = Date.now()): { points: PriceViewsPoint[]; priceLimit: number | null } {
  const items = ads.flatMap((ad) => {
    if (!ad.id || ad.price_type === 'GIVE_AWAY' || !ad.price || ad.price <= 0) return [];
    const stats = statsFor(ad, statsData);
    const days = daysOnline(stats?.activated_at, now);
    if (!stats || days === null) return [];
    return [{ file: ad.file, title: ad.title, price: ad.price, views: stats.views, viewsPerDay: stats.views / days }];
  });
  const { points, priceLimit } = markOverpriced(items);
  return { points, priceLimit };
}
