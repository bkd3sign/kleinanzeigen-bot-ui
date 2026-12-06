import { STATUS_ORDER, getStatusLabel, getStatusVariant, statsFor, type AdStatusLabel } from '@/lib/ads/status';
import type { BadgeVariant } from '@/components/ui';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';

export interface StatusBucket {
  label: AdStatusLabel;
  variant: BadgeVariant;
  count: number;
}

/**
 * Ads by status for the donut. The status labels are mutually exclusive (the first matching rule of `STATUS_ORDER` names
 * an ad), so the counts add up to the number of ads. Empty buckets are left out; the order is the status order.
 */
export function statusBuckets(ads: readonly AdListItem[], statsData?: StatsResponse): StatusBucket[] {
  const counts = new Map<AdStatusLabel, number>();
  for (const ad of ads) {
    const label = getStatusLabel(ad, statsFor(ad, statsData));
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return STATUS_ORDER.filter((label) => counts.has(label)).map((label) => ({ label, variant: getStatusVariant(label), count: counts.get(label)! }));
}
