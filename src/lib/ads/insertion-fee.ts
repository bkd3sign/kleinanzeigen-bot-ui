import type { Catalog, InsertionFee } from '@/types/catalog';
import { getCategoryRules } from '@/lib/ads/category-rules';

/** Account buckets of new ads (`usage.categories[].category` of the management response). */
export const CONSUMER_GOODS_BUCKET = 'CONSUMER_GOODS';
export const VEHICLE_PARTS_BUCKET = 'VEHICLE_PARTS';

/**
 * Buckets that share the general free-ad limit (100 new in 30 days). Kleinanzeigen asked for payment at CONSUMER_GOODS 96 +
 * VEHICLE_PARTS 4 (09.12.2026); services and jobs share it per the help article [INFERENCE: as own buckets].
 */
export const GENERAL_QUOTA_BUCKETS: ReadonlySet<string> = new Set([CONSUMER_GOODS_BUCKET, VEHICLE_PARTS_BUCKET, 'SERVICES', 'JOBS']);

/** Id of the summed view of `GENERAL_QUOTA_BUCKETS` (dashboard card, dialogs, 409 `quota_full`). */
export const GENERAL_QUOTA = 'GENERAL';

/** Groups of Kleinanzeigen's fee rules (help article 17087642921628 and the vehicle packages 28175752634012). */
export type FeeGroup = 'goods' | 'vehicle-parts' | 'cars' | 'vehicles' | 'real-estate' | 'unknown';

// Autoteile & Reifen, Motorradteile & Zubehör: own bucket `VEHICLE_PARTS` (seen in the live management JSON).
// Fahrräder, Weiteres Auto, Rad & Boot and Reparaturen stay with the goods (ruling B, 27.11.2026) until a usage delta disproves it.
const VEHICLE_PARTS_ROOTS = ['210/223', '210/306'];

const isUnder = (id: string, root: string): boolean => id === root || id.startsWith(`${root}/`);

/** Fee group of a category; `unknown` for an unknown id, a top level without rules and an older catalog. */
export function feeGroupOf(catalog: Catalog, categoryId: string): FeeGroup {
  if (!categoryId || !catalog.categories[categoryId]) return 'unknown';
  switch (getCategoryRules(catalog, categoryId)?.categoryCluster) {
    case 'GENERAL':
      return VEHICLE_PARTS_ROOTS.some((root) => isUnder(categoryId, root)) ? 'vehicle-parts' : 'goods';
    case 'CARS':
      return 'cars';
    case 'MOTORS':
      return 'vehicles';
    case 'REAL_ESTATE_RESIDENTIAL':
    case 'REAL_ESTATE_NON_RESIDENTIAL':
      return 'real-estate';
    default:
      return 'unknown';
  }
}

/**
 * Kleinanzeigen's free-ad limit of a category for a private poster, from the catalog. `-1` = unlimited, null = no limit known (older
 * catalog file, unknown id, category without a recorded fee): show a plain count. The `description` text of a fee set is dropped.
 */
export function getInsertionFee(catalog: Catalog, categoryId: string): InsertionFee | null {
  const entry = catalog.categories[categoryId];
  const set = entry?.insertion_fee ? catalog.insertion_fees?.[entry.insertion_fee] : undefined;
  if (!entry || !set) return null;
  const { clusterName, newAdsQuota, liveAdsQuota, price } = set;
  return { clusterName, newAdsQuota, liveAdsQuota, price, source: entry.insertion_fee_source ?? 'recorded' };
}

/**
 * Account bucket a category's new ads count in, or null where the link is not proven. Both buckets count against the shared
 * general limit (`GENERAL_QUOTA_BUCKETS`); services and jobs share it too (help article) [INFERENCE that Kleinanzeigen books
 * them under `CONSUMER_GOODS`].
 */
export function quotaBucketOf(catalog: Catalog, categoryId: string): string | null {
  const group = feeGroupOf(catalog, categoryId);
  if (group === 'goods') return CONSUMER_GOODS_BUCKET;
  return group === 'vehicle-parts' ? VEHICLE_PARTS_BUCKET : null;
}
