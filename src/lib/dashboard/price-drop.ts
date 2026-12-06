import { getCurrentPrice } from '@/lib/ads/pricing';
import type { AdListItem } from '@/types/ad';

export interface PriceDropStats {
  /** Ads with an enabled automatic price reduction. */
  active: number;
  /** Average share (percent, whole number) the current price lies below the original one, over the ads already reduced; null when none is. */
  averageDropPercent: number | null;
}

/** Original price vs. current price of the ads with a running automatic price reduction. */
export function priceDropStats(ads: readonly AdListItem[]): PriceDropStats {
  let active = 0;
  let reduced = 0;
  let dropSum = 0;
  for (const ad of ads) {
    if (!ad.auto_price_reduction?.enabled) continue;
    active += 1;
    const current = getCurrentPrice(ad);
    if (current === null || !ad.price || ad.price <= 0 || current >= ad.price) continue;
    reduced += 1;
    dropSum += ((ad.price - current) / ad.price) * 100;
  }
  return { active, averageDropPercent: reduced > 0 ? Math.round(dropSum / reduced) : null };
}
