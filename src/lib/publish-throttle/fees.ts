import type { Catalog } from '@/types/catalog';
import type { FeeNotice } from '@/lib/ads/fee-rules';
import type { ListedAd } from '@/lib/ads/ad-list';
import { feeStopsOf, ruleNoticeOf, type PostedListing } from '@/lib/ka/fee-check';
import { isOnlineOnKA } from '@/lib/ads/status';
import { currentStats } from '@/lib/stats/current-stats';
import { loadStats } from '@/lib/stats/stats-fetcher';

/**
 * Ads of an unattended publish that cost money by the rules (a scheduled run decides alone, no live question). Local estimates (real estate and
 * vehicles beyond the free count) count too; the run's own ads count for each other in the targets' order, so two new garages with one free slot stop the second.
 */
export function paidScheduledAds(workspace: string, catalog: Catalog, listed: ListedAd[], targets: ListedAd[]) {
  const items = listed.map((ad) => ad.item);
  const stats = loadStats(workspace);
  const online = currentStats(stats);
  const notices: Record<string, FeeNotice> = {};
  const posted: PostedListing[] = [];
  for (const { item } of targets) {
    const notice = ruleNoticeOf(catalog, items, stats, { category: item.category, price: item.price, file: item.file }, null, posted);
    if (notice) notices[item.file] = notice;
    if (!notice || notice.reason === 'quota-full') {
      // A due republish replaces its own online listing; anything else is one more ad online.
      posted.push({ category: typeof item.category === 'string' ? item.category : '', adds: !isOnlineOnKA(item, online) });
    }
  }
  return feeStopsOf(targets, notices, { estimates: true });
}
