import path from 'path';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { CONSUMER_GOODS_BUCKET } from '@/lib/ads/insertion-fee';
import { consumerGoodsLimit, countsAgainstQuota } from '@/lib/ads/quota-view';
import { buildAdList, type ListedAd } from '@/lib/ads/ad-list';
import { runTargets } from '@/lib/ads/run-targets';
import { readMergedConfig } from '@/lib/yaml/config';
import { toNFC } from '@/lib/images/normalize';
import { jobs } from '@/lib/bot/jobs';
import { adsSelectorOfCommand } from '@/lib/bot/ads-selector';
import type { Catalog } from '@/types/catalog';

export type QuotaCheck =
  | { ok: true }
  | { ok: false; code: 'quota_full'; bucket: string; used: number; limit: number; free: number; requested: number };

export type QuotaFull = Extract<QuotaCheck, { ok: false }>;

/** Quota numbers older than this are not trusted for an unattended decision (see the scheduler). */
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

function defaultRepublicationInterval(workspace: string): number | undefined {
  try {
    const defaults = readMergedConfig(workspace).ad_defaults as { republication_interval?: unknown } | undefined;
    return typeof defaults?.republication_interval === 'number' ? defaults.republication_interval : undefined;
  } catch {
    return undefined;
  }
}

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
  const items = runTargets('publish', run.ads, listed.map((ad) => ad.item), { defaultInterval: defaultRepublicationInterval(workspace) });
  return items.map((item) => byItem.get(item)!);
}

/**
 * Targets split into those that count against `CONSUMER_GOODS` and the rest. The rule and the limit are the
 * ones the GUI shows (`quota-view`): one implementation, so the dialog and the gate never disagree.
 */
function splitByBucket(catalog: Catalog, targets: ListedAd[]): { general: ListedAd[]; others: ListedAd[]; limit: number | null } {
  const general: ListedAd[] = [];
  const others: ListedAd[] = [];
  for (const ad of targets) {
    // A YAML file may hold a number (`category: 161`); the app treats only strings as category ids.
    (countsAgainstQuota(catalog, ad.item.category) ? general : others).push(ad);
  }
  return { general, others, limit: general.length > 0 ? consumerGoodsLimit(catalog)?.limit ?? null : null };
}

const PENDING = new Set(['queued', 'running', 'waiting_for_user']);

/**
 * Ads of publish jobs of this workspace that are queued or running and would create a general listing (not yet in
 * Kleinanzeigen's count). A set: an ad that several jobs cover counts once.
 */
function pendingGeneralListings(workspace: string, catalog: Catalog, listed: ListedAd[]): Set<ListedAd> {
  const pending = new Set<ListedAd>();
  for (const job of jobs.values()) {
    if (job.workspace !== workspace || !PENDING.has(job.status) || job.command.split(/\s+/)[0] !== 'publish') continue;
    const run = { ads: adsSelectorOfCommand(job.command), files: job.files };
    for (const ad of splitByBucket(catalog, publishTargets(workspace, run, listed)).general) pending.add(ad);
  }
  return pending;
}

export interface PublishPlan {
  check: QuotaCheck;
  /** Targets of the run that do NOT count against the full bucket (the scheduler still publishes these). */
  others: ListedAd[];
  /** Targets that count against `CONSUMER_GOODS`. */
  general: ListedAd[];
}

/** `workspace`-relative POSIX path of a listed ad as it is on disk (what `Job.files` holds). */
export const adFilePath = (workspace: string, ad: ListedAd): string => path.relative(workspace, ad.abs).split(path.sep).join('/');

/**
 * Would this publish create more new listings than the account has free slots? One server-side enforcement point for the publish route, the
 * repeat route and the scheduler. Only ads of the general fee cluster count against `CONSUMER_GOODS` (see `quotaBucketOf`); everything else
 * (vehicles, real estate, unknown buckets, no stats, a catalog without fees, an unlimited cluster) never stops.
 * `used` = the last synced `newAds` plus the general listings of queued/running publish jobs of the workspace (soft: a running job's ads may
 * already be in the synced number). `files`: validated workspace-relative paths of a partial publish, replacing the ads of `ads`.
 * `listed`: the ad list of this request; read here when the caller has none.
 */
export function planPublishQuota(workspace: string, run: Run, listed?: ListedAd[]): PublishPlan {
  const quota = loadStats(workspace).quota;
  const catalog = loadCatAttrsData();
  if (!quota || !catalog) return { check: { ok: true }, others: [], general: [] };
  const ads = listed ?? buildAdList(workspace, { migrate: false }).ads;

  const split = splitByBucket(catalog, publishTargets(workspace, run, ads));
  const { others, limit } = split;
  if (split.general.length === 0 || limit === null) return { check: { ok: true }, others, general: split.general };

  // An ad a queued or running job already covers is counted there (in `used`), not a second time as this request's.
  const claimed = pendingGeneralListings(workspace, catalog, ads);
  const general = split.general.filter((ad) => !claimed.has(ad));
  const used = (quota.buckets.find((b) => b.bucket === CONSUMER_GOODS_BUCKET)?.newAds ?? 0) + claimed.size;
  const free = Math.max(0, limit - used);
  if (general.length <= free) return { check: { ok: true }, others, general };
  return { check: { ok: false, code: 'quota_full', bucket: CONSUMER_GOODS_BUCKET, used, limit, free, requested: general.length }, others, general };
}

export function checkPublishQuota(workspace: string, run: Run, listed?: ListedAd[]): QuotaCheck {
  return planPublishQuota(workspace, run, listed).check;
}
