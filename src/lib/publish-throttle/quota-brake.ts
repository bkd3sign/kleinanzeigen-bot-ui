import type { ListedAd } from '@/lib/ads/ad-list';
import { syncLiveStatus } from '@/lib/stats/live-sync';
import { generalQuotaSnapshot } from '@/lib/stats/quota';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { reasonOf } from '@/lib/log/reason';

export interface QuotaNumbers {
  freeQuota: number | null;
  quotaPercent: number | null;
  used: number | null;
  limit: number | null;
  checkedAt?: string;
}

/** Quota numbers a stopped queue decides on; null when the limit is unknown or the numbers are stale. `listed`: the caller's ad list, when it has one already. */
export function cachedQuota(workspace: string, listed?: ListedAd[]): QuotaNumbers {
  const snapshot = generalQuotaSnapshot(workspace, listed);
  if (!snapshot) return { freeQuota: null, quotaPercent: null, used: null, limit: null };
  const checkedAt = loadStats(workspace).quota?.fetched_at;
  return { freeQuota: snapshot.free, quotaPercent: snapshot.percent, used: snapshot.used, limit: snapshot.limit, ...(checkedAt ? { checkedAt } : {}) };
}

/**
 * Asks Kleinanzeigen for fresh quota numbers before a release decision, then reads them. The sync is the background one: it never runs while a
 * bot job, the post-job sync or the VNC kiosk holds the browser and keeps its refusal backoff, so every outcome but a fresh answer (busy browser,
 * a real refusal, an unreachable site) leaves the cached numbers, which are still used while not stale. Nothing here sets or clears a stop.
 * `force` is for an explicit user check only.
 */
export async function refreshQuotaForRelease(workspace: string, options: { force?: boolean } = {}): Promise<QuotaNumbers> {
  try {
    await syncLiveStatus(workspace, options.force ? { force: true } : {});
  } catch (err) {
    console.warn('[publish-throttle] quota refresh failed:', reasonOf(err));
  }
  return cachedQuota(workspace);
}
