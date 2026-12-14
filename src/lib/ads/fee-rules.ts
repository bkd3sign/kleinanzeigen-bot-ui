// What a new listing would cost on Kleinanzeigen, from the rules alone (catalog fee sets + the published fee rules).
// Pure: the live answer for cars (`lib/ka/fee-check.ts`) wins over these rules where Kleinanzeigen gives one.
// Uses the catalog's `insertion_fees` (the fee sets of the listing form).

import type { Catalog } from '@/types/catalog';
import { feeGroupOf, getInsertionFee } from '@/lib/ads/insertion-fee';

export type FeeReason = 'price' | 'live-limit' | 'new-limit' | 'quota-full';

export interface FeeNotice {
  reason: FeeReason;
  /** „9,99 €“; null when Kleinanzeigen names no amount. */
  price: string | null;
  /** The sentence the hint shows. */
  text: string;
  /** `ka` = live answer of Kleinanzeigen, `catalog` = Kleinanzeigen's fee set, `help` = help article. */
  source: 'ka' | 'catalog' | 'help';
  /** Counted from the local ad list, not by Kleinanzeigen: shown as an estimate. */
  approximate: boolean;
}

/** Ads of the same fee set, the checked ad left out: online now, and posted within the last 30 days. */
export interface FeeCounts { live: number; recent: number }

/** The synced shared general quota (goods and vehicle parts count together); `label` names the summed buckets. */
export interface GoodsQuota { used: number; limit: number; price: string; label: string }

/** P: „Autos ab einem Preis von 30.000 €“ are never free (also KA's live `getMotorsFee` answer). */
export const CAR_PRICE_LIMIT = 30_000;
/** P: other vehicles from 45.000 € are never free. */
export const VEHICLE_PRICE_LIMIT = 45_000;

const ads = (n: number): string => (n === 1 ? '1 Anzeige' : `${n} Anzeigen`);

/** Fee notice of posting this ad new, or null when it is free (or nothing is known). */
export function ruleFeeNotice(
  catalog: Catalog,
  ad: { category?: string | null; price?: number | null },
  counts: FeeCounts,
  goods: GoodsQuota | null,
): FeeNotice | null {
  const category = typeof ad.category === 'string' ? ad.category : '';
  const group = feeGroupOf(catalog, category);
  const fee = getInsertionFee(catalog, category);
  const price = typeof ad.price === 'number' ? ad.price : 0;

  if (group === 'goods' || group === 'vehicle-parts') {
    if (!goods || goods.used < goods.limit) return null;
    return {
      reason: 'quota-full', price: goods.price, source: 'catalog', approximate: false,
      text: `Dein kostenloses Kontingent ist voll (${goods.used} von ${goods.limit} neuen Anzeigen in 30 Tagen, ${goods.label}): Diese Anzeige kostet ${goods.price}.`,
    };
  }
  if (!fee || (group !== 'cars' && group !== 'vehicles' && group !== 'real-estate')) return null;

  const limit = group === 'cars' ? CAR_PRICE_LIMIT : group === 'vehicles' ? VEHICLE_PRICE_LIMIT : null;
  if (limit !== null && price >= limit) {
    const what = group === 'cars' ? 'Autos' : 'Fahrzeuge';
    return {
      reason: 'price', price: fee.price, source: 'help', approximate: false,
      text: `${what} ab ${limit.toLocaleString('de-DE')} € sind bei Kleinanzeigen nie kostenlos: Diese Anzeige kostet ${fee.price}.`,
    };
  }
  if (fee.liveAdsQuota >= 0 && counts.live >= fee.liveAdsQuota) {
    return {
      reason: 'live-limit', price: fee.price, source: 'catalog', approximate: true,
      text: `Kostenlos sind ${ads(fee.liveAdsQuota)} gleichzeitig in „${fee.clusterName}“ – du hast schon ${counts.live} online. Diese kostet ${fee.price}.`,
    };
  }
  if (fee.newAdsQuota > 0 && counts.recent >= fee.newAdsQuota) {
    return {
      reason: 'new-limit', price: fee.price, source: 'catalog', approximate: true,
      text: `Kostenlos sind ${ads(fee.newAdsQuota)} in 30 Tagen in „${fee.clusterName}“ – du hast schon ${counts.recent} eingestellt. Diese kostet ${fee.price}.`,
    };
  }
  return null;
}

/**
 * What extending the ad costs, or null when it is free. G: commercial real estate, garages, containers, plots and
 * holiday homes — „Verlängerung kostet ebenso“. Residential real estate and everything else extend for free.
 */
export function extendFeeOf(catalog: Catalog, category: string | null | undefined): string | null {
  if (typeof category !== 'string' || feeGroupOf(catalog, category) !== 'real-estate') return null;
  const fee = getInsertionFee(catalog, category);
  return fee && fee.clusterName === 'Nichtwohnimmobilien' ? fee.price : null;
}
