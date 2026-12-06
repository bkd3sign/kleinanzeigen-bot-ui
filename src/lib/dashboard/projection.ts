import { getCurrentPrice, projectReposts } from '@/lib/ads/pricing';
import type { AdListItem } from '@/types/ad';

const DAY_MS = 86_400_000;
/** Enough future reposts for the longest range even at a daily interval. */
const MAX_STEPS = 60;

/** Local calendar day as `YYYY-MM-DD` (the `price_drop` filter of the ads list uses the same key). */
export function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export interface PriceChange {
  file: string;
  title: string;
  from: number;
  to: number;
}

export interface ProjectionPoint {
  /** Days from today (0 = today). */
  day: number;
  /** Calendar day of the point (`YYYY-MM-DD`). */
  date: string;
  /** Sum of the projected prices of all ads with an automatic price reduction at the end of that day. */
  total: number;
  /** Ads whose price drops on this day (empty on day 0 and on days without a step). */
  changes: PriceChange[];
}

export interface SalesValueProjection {
  points: ProjectionPoint[];
  /** Sum of the minimum prices: the line the total cannot fall below. */
  floor: number;
  /** Ads in the sum. */
  adCount: number;
}

/** Ads with an automatic price reduction and their upcoming reposts. */
function upcoming(ads: readonly AdListItem[]) {
  return ads
    .filter((ad) => ad.auto_price_reduction?.enabled && ad.price)
    .map((ad) => ({
      ad,
      current: getCurrentPrice(ad) ?? ad.price ?? 0,
      future: projectReposts(ad, MAX_STEPS).filter((p) => !p.isPast),
    }))
    .filter((p) => p.future.length > 0);
}

/** Calendar days (`YYYY-MM-DD`) on which the ad's projected price drops. */
export function priceDropDays(ad: AdListItem): Set<string> {
  const days = new Set<string>();
  for (const { current, future } of upcoming([ad])) {
    let price = current;
    for (const step of future) {
      if (step.price < price) days.add(dayKey(step.date));
      price = step.price;
    }
  }
  return days;
}

/**
 * Sales value of the ads with an automatic price reduction over the next `days` calendar days: each ad keeps its current
 * price until the day of its next projected repost (from `projectReposts`), then that repost's price. Null without such an ad.
 */
export function salesValueProjection(ads: readonly AdListItem[], days: number, now: Date = new Date()): SalesValueProjection | null {
  const projected = upcoming(ads);
  if (projected.length === 0) return null;

  // End of each calendar day from today on; a repost on that day counts for it
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endOfDay = (day: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + day + 1).getTime() - 1;

  // Price of every ad on every day, walking its repost dates once
  const prices = projected.map((p) => {
    const row: number[] = [];
    let price = p.current;
    let next = 0;
    for (let day = 0; day <= days; day++) {
      const until = endOfDay(day);
      while (next < p.future.length && p.future[next].date.getTime() <= until) price = p.future[next++].price;
      row.push(price);
    }
    return row;
  });

  const points = Array.from({ length: days + 1 }, (_, day) => ({
    day,
    date: dayKey(new Date(today.getTime() + day * DAY_MS + DAY_MS / 2)),
    total: prices.reduce((sum, row) => sum + row[day], 0),
    changes: day === 0
      ? []
      : projected.flatMap((p, i) => (prices[i][day] < prices[i][day - 1]
        ? [{ file: p.ad.file, title: p.ad.title, from: prices[i][day - 1], to: prices[i][day] }]
        : [])),
  }));
  const floor = projected.reduce((sum, p) => sum + (p.ad.auto_price_reduction?.min_price ?? 0), 0);
  return { points, floor, adCount: projected.length };
}
