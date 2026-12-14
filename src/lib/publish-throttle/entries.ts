import type { QueueEntry } from '@/types/publish-throttle';
import type { StatsFile } from '@/types/stats';
import type { ListedAd } from '@/lib/ads/ad-list';
import { isIncomplete, isOutdated } from '@/lib/ads/catalog-check';
import { countsAgainstQuota } from '@/lib/ads/quota-view';
import { getExpiryDate, statsFor } from '@/lib/ads/status';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { currentStats } from '@/lib/stats/current-stats';

export type RejectReason = 'orphaned' | 'outdated' | 'incomplete';

/** Why an ad must not be queued; null for a publishable ad. */
export function rejectReasonOf(ad: ListedAd): RejectReason | null {
  if (ad.item.is_orphaned) return 'orphaned';
  if (isOutdated(ad.item)) return 'outdated';
  if (isIncomplete(ad.item)) return 'incomplete';
  return null;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** A queue entry for a listed ad: a due republication when it has an id, else a new ad; the end date is the own sync's, else the estimate. */
export function entryOf(
  workspace: string,
  ad: ListedAd,
  meta: Pick<QueueEntry, 'enqueuedAt' | 'feesConfirmed' | 'source' | 'keepOld'>,
  stats: StatsFile = loadStats(workspace),
): QueueEntry {
  const catalog = loadCatAttrsData();
  const end = getExpiryDate(ad.item, statsFor(ad.item, currentStats(stats)))?.date;
  return {
    file: ad.item.file,
    kind: ad.item.id != null ? 'due' : 'new',
    ...(ad.item.id != null ? { adId: Number(ad.item.id) } : {}),
    ...(end ? { expiresOn: `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}` } : {}),
    ...meta,
    inGeneralQuota: catalog ? countsAgainstQuota(catalog, typeof ad.item.category === 'string' ? ad.item.category : null) : false,
  };
}
