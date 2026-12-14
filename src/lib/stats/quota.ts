import { loadStats } from '@/lib/stats/stats-fetcher';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { GENERAL_QUOTA } from '@/lib/ads/insertion-fee';
import { consumerGoodsLimit, countsAgainstQuota, generalUsage } from '@/lib/ads/quota-view';
import { buildAdList, type ListedAd } from '@/lib/ads/ad-list';
import { runTargets } from '@/lib/ads/run-targets';
import { adDefaultRepublicationInterval } from '@/lib/yaml/config';
import { toNFC } from '@/lib/images/normalize';
import { jobs } from '@/lib/bot/jobs';
import { adsSelectorOfCommand } from '@/lib/bot/ads-selector';
import type { Catalog } from '@/types/catalog';
import type { Job } from '@/types/bot';

export type QuotaCheck =
  | { ok: true }
  | { ok: false; code: 'quota_full'; bucket: string; label: string; used: number; limit: number; free: number; requested: number };

export type QuotaFull = Extract<QuotaCheck, { ok: false }>;

/** Quota numbers older than this are not trusted for an unattended decision (the publish queue's quota brake). */
export const QUOTA_STALE_MS = 24 * 60 * 60_000;

/** „100 von 100 genutzt“, the numbers of a full bucket as the job log and the dialogs name them. */
export const quotaFullMessage = (full: QuotaFull): string => `${full.used} von ${full.limit} genutzt`;

/** True when the workspace has quota numbers but they are older than `QUOTA_STALE_MS`. */
export function isQuotaStale(workspace: string, now: number = Date.now()): boolean {
  const fetchedAt = loadStats(workspace).quota?.fetched_at;
  if (!fetchedAt) return false;
  const at = Date.parse(fetchedAt);
  return Number.isNaN(at) || now - at > QUOTA_STALE_MS;
}

export interface Run { ads: string; files?: string[] }

/**
 * The ads a publish creates a listing for: every new ad and every due republication (the bot deletes and
 * re-creates those), picked like the run dialog does (`runTargets`), or exactly the chosen `files`.
 */
export function publishTargets(workspace: string, run: Run, listed: ListedAd[]): ListedAd[] {
  if (run.files) {
    const chosen = new Set(run.files.map(toNFC));
    return listed.filter((ad) => chosen.has(ad.item.file));
  }
  const byItem = new Map(listed.map((ad) => [ad.item, ad]));
  const items = runTargets('publish', run.ads, listed.map((ad) => ad.item), { defaultInterval: adDefaultRepublicationInterval(workspace) });
  return items.map((item) => byItem.get(item)!);
}

/**
 * Targets that count against the shared general limit, and that limit. The rule and the limit are the
 * ones the GUI shows (`quota-view`): one implementation, so the dialog and the gate never disagree.
 */
function splitByBucket(catalog: Catalog, targets: ListedAd[]): { general: ListedAd[]; limit: number | null } {
  // A YAML file may hold a number (`category: 161`); the app treats only strings as category ids.
  const general = targets.filter((ad) => countsAgainstQuota(catalog, ad.item.category));
  return { general, limit: general.length > 0 ? consumerGoodsLimit(catalog)?.limit ?? null : null };
}

const PENDING = new Set(['queued', 'running', 'waiting_for_user']);

const isPendingPublish = (job: Job, workspace: string): boolean =>
  job.workspace === workspace && PENDING.has(job.status) && job.command.split(/\s+/)[0] === 'publish';

function hasPendingPublishJob(workspace: string): boolean {
  for (const job of jobs.values()) if (isPendingPublish(job, workspace)) return true;
  return false;
}

/**
 * Ads of publish jobs of this workspace that are queued or running and would create a general listing (not yet in
 * Kleinanzeigen's count). A set: an ad that several jobs cover counts once.
 */
function pendingGeneralListings(workspace: string, catalog: Catalog, listed: ListedAd[]): Set<ListedAd> {
  const pending = new Set<ListedAd>();
  for (const job of jobs.values()) {
    if (!isPendingPublish(job, workspace)) continue;
    const run = { ads: adsSelectorOfCommand(job.command), files: job.files };
    for (const ad of splitByBucket(catalog, publishTargets(workspace, run, listed)).general) pending.add(ad);
  }
  return pending;
}

/**
 * Would this publish create more new listings than the account has free slots? One server-side enforcement point for the publish and repeat routes.
 * Ads of the general fee cluster (goods and vehicle parts, see `quotaBucketOf`) count against one shared limit;
 * everything else (vehicles, real estate, unknown buckets, no stats, a catalog without fees, an unlimited cluster) never stops.
 * `used` = the last synced sum of the general buckets plus the general listings of queued/running publish jobs of the workspace (soft: a
 * running job's ads may already be in the synced number). `files`: validated workspace-relative paths of a partial publish, replacing the ads
 * of `ads`. `listed`: the ad list of this request; read here when the caller has none.
 */
export function checkPublishQuota(workspace: string, run: Run, listed?: ListedAd[]): QuotaCheck {
  const quota = loadStats(workspace).quota;
  const catalog = loadCatAttrsData();
  if (!quota || !catalog) return { ok: true };
  const ads = listed ?? buildAdList(workspace, { migrate: false }).ads;

  const split = splitByBucket(catalog, publishTargets(workspace, run, ads));
  const { limit } = split;
  if (split.general.length === 0 || limit === null) return { ok: true };

  // An ad a queued or running job already covers is counted there (in `used`), not a second time as this request's.
  const claimed = pendingGeneralListings(workspace, catalog, ads);
  const general = split.general.filter((ad) => !claimed.has(ad));
  const usage = generalUsage(quota);
  const used = (usage?.used ?? 0) + claimed.size;
  const free = Math.max(0, limit - used);
  if (general.length <= free) return { ok: true };
  return { ok: false, code: 'quota_full', bucket: GENERAL_QUOTA, label: usage?.label ?? 'Waren', used, limit, free, requested: general.length };
}

/**
 * Free slots of the shared general limit and the used share in percent, for the publish throttle; null when the limit is unknown
 * (no stats, no catalog, an unlimited cluster) or the numbers are stale. Counts what queued or running publish jobs still add.
 */
export function generalQuotaSnapshot(workspace: string, listed?: ListedAd[]): { free: number; percent: number; used: number; limit: number } | null {
  if (isQuotaStale(workspace)) return null;
  const quota = loadStats(workspace).quota;
  const catalog = loadCatAttrsData();
  if (!quota || !catalog) return null;
  const limit = consumerGoodsLimit(catalog)?.limit ?? null;
  if (limit === null) return null;
  // The ads are parsed only when a pending publish job could add listings.
  const claimed = hasPendingPublishJob(workspace) ? pendingGeneralListings(workspace, catalog, listed ?? buildAdList(workspace, { migrate: false }).ads) : new Set<ListedAd>();
  const used = (generalUsage(quota)?.used ?? 0) + claimed.size;
  return { free: Math.max(0, limit - used), percent: limit > 0 ? (used / limit) * 100 : 100, used, limit };
}
