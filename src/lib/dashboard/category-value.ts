import { getCurrentPrice } from '@/lib/ads/pricing';
import type { AdListItem } from '@/types/ad';

/** Group name of ads without a category. */
export const UNCATEGORIZED = 'Unbekannt';

/** What an ad is worth now: the reduced price while a price reduction runs, else the list price (no price = 0). */
export function adValue(ad: AdListItem): number {
  return getCurrentPrice(ad) ?? ad.price ?? 0;
}

export interface CategoryValue {
  cat: string;
  count: number;
  /** Sum of the current prices of the category's ads. */
  value: number;
}

/** Ads grouped by category, biggest bound value first (ties: more ads, then name). */
export function categoryValues(ads: readonly AdListItem[]): CategoryValue[] {
  const groups = new Map<string, CategoryValue>();
  for (const ad of ads) {
    const cat = ad.category || UNCATEGORIZED;
    const group = groups.get(cat) ?? { cat, count: 0, value: 0 };
    group.count += 1;
    group.value += adValue(ad);
    groups.set(cat, group);
  }
  return [...groups.values()].sort((a, b) => b.value - a.value || b.count - a.count || a.cat.localeCompare(b.cat));
}

/** Ads grouped by category, most ads first (ties: name). */
export function categoryCounts(ads: readonly AdListItem[]): CategoryValue[] {
  return categoryValues(ads).sort((a, b) => b.count - a.count || a.cat.localeCompare(b.cat));
}

/** Whole percent `part` makes of `total`; 0 for an empty total. */
export function percentOf(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}
