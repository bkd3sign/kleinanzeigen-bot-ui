import { adValue } from '@/lib/dashboard/category-value';
import type { AdListItem } from '@/types/ad';
import type { PriceSuggestion } from '@/types/stats';

/** From this gap (percent above Kleinanzeigen's recommendation) an ad counts as priced too high. */
export const GAP_HIGH_FROM = 10;
/** Above this gap (up to `GAP_HIGH_FROM`) the price deserves a look; at or below it is fine. */
export const GAP_NOTICE_ABOVE = 5;

export type GapTone = 'red' | 'yellow' | 'green';

/** Gap of the price to the recommendation in percent of the recommendation (+18 = 18 % above); null without a usable pair. */
export function priceGapPercent(price: number, recommended: number): number | null {
  if (!(price > 0) || !(recommended > 0)) return null;
  return ((price - recommended) / recommended) * 100;
}

/** Red from +10 %, yellow above +5 %, green otherwise (cheaper than the recommendation is never a problem). */
export function gapTone(percent: number): GapTone {
  if (percent >= GAP_HIGH_FROM) return 'red';
  return percent > GAP_NOTICE_ABOVE ? 'yellow' : 'green';
}

export const isAboveSuggestion = (percent: number): boolean => percent >= GAP_HIGH_FROM;

export interface PriceGapRow {
  ad: AdListItem;
  price: number;
  suggestion: PriceSuggestion;
  gap: number;
  tone: GapTone;
}

/** The ad's price against its recommendation; null without a recommendation or a usable pair. */
export function priceGapOf(ad: AdListItem, suggestion: PriceSuggestion | undefined): PriceGapRow | null {
  if (!suggestion) return null;
  const price = adValue(ad);
  const gap = priceGapPercent(price, suggestion.recommended);
  return gap === null ? null : { ad, price, suggestion, gap, tone: gapTone(gap) };
}

/** Ads with a stored recommendation and a price, the ones furthest above it first. */
export function priceGapRows(ads: readonly AdListItem[], suggestions: Readonly<Record<string, PriceSuggestion>> | undefined): PriceGapRow[] {
  return ads
    .flatMap((ad) => {
      const row = ad.id ? priceGapOf(ad, suggestions?.[String(ad.id)]) : null;
      return row ? [row] : [];
    })
    .sort((a, b) => b.gap - a.gap || (a.ad.title || '').localeCompare(b.ad.title || '', 'de'));
}

/** The oldest `fetched_at` among the rows (what the „Stand“ footer shows); null without rows. */
export function oldestFetchedAt(rows: readonly PriceGapRow[]): string | null {
  const times = rows.map((r) => r.suggestion.fetched_at).filter((t) => !Number.isNaN(Date.parse(t))).sort((a, b) => Date.parse(a) - Date.parse(b));
  return times[0] ?? null;
}
