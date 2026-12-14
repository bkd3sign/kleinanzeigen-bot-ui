// Would posting an ad new cost money on Kleinanzeigen? Cars ask Kleinanzeigen live (the listing form's
// `postListingWeb.motorsFee.getMotorsFee`, KA's amount and reason 1:1); everything else and every failed live
// question use the rule table (`fee-rules.ts`) with the counts of the local ad list and the synced goods quota.

import { z } from 'zod';
import type { Catalog } from '@/types/catalog';
import type { AdListItem } from '@/types/ad';
import type { StatsFile } from '@/types/stats';
import type { ListedAd } from '@/lib/ads/ad-list';
import { feeGroupOf, getInsertionFee } from '@/lib/ads/insertion-fee';
import { ruleFeeNotice, type FeeCounts, type FeeNotice, type GoodsQuota } from '@/lib/ads/fee-rules';
import { consumerGoodsLimit, generalUsage } from '@/lib/ads/quota-view';
import { isOnlineOnKA } from '@/lib/ads/status';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { currentStats } from '@/lib/stats/current-stats';
import { callKaAction, decodeFlatAnswer } from './action';

const ACTION = 'postListingWeb.motorsFee.getMotorsFee';
/** Kleinanzeigen's form asks only for this category (Autos). */
const CARS_CATEGORY_ID = 216;
const CACHE_MS = 10 * 60_000;
const FAILED_CACHE_MS = 60_000;
const CACHE_MAX = 500;
const RECENT_MS = 30 * 24 * 60 * 60_000;

const answerSchema = z.object({
  isFeeRequired: z.boolean(),
  fee: z.object({ price: z.string(), reason: z.object({ description: z.string() }).optional() }).optional(),
});

/** Live answer: a notice, `free`, or null when Kleinanzeigen gave none (no session, refused, changed format). */
type LiveAnswer = FeeNotice | 'free' | null;

// Key: workspace, time of the last sync, price. A new sync changes the key, so its answers are asked anew. A failed
// call is kept briefly too, so a list refresh or a publish click does not ask again while Kleinanzeigen refuses.
// Bounded: the price comes from the form, so expired entries go first, then the oldest.
const cache = new Map<string, { until: number; answer: LiveAnswer }>();

function remember(key: string, answer: LiveAnswer, now: number): void {
  if (cache.size >= CACHE_MAX) {
    for (const [k, v] of cache) if (v.until <= now) cache.delete(k);
  }
  while (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
  cache.set(key, { until: now + (answer === null ? FAILED_CACHE_MS : CACHE_MS), answer });
}

/** KA's price „9,99“ as the app shows amounts („9,99 €“). */
const withEuro = (price: string): string => (price.includes('€') ? price : `${price} €`);

export function parseMotorsFee(answer: unknown): LiveAnswer {
  const parsed = answerSchema.safeParse(Array.isArray(answer) ? decodeFlatAnswer(answer) : answer);
  if (!parsed.success) return null;
  if (!parsed.data.isFeeRequired) return 'free';
  const price = parsed.data.fee ? withEuro(parsed.data.fee.price) : null;
  const reason = parsed.data.fee?.reason?.description;
  return {
    reason: 'price', price, source: 'ka', approximate: false,
    text: reason ?? (price ? `Diese Anzeige kostet bei Kleinanzeigen ${price}.` : 'Diese Anzeige kostet bei Kleinanzeigen Geld.'),
  };
}

async function liveCarFee(workspace: string, syncedAt: string, price: number, mayAsk: () => boolean): Promise<LiveAnswer> {
  const key = `${workspace}\n${syncedAt}\n${price}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit) {
    if (hit.until > now) return hit.answer;
    cache.delete(key);
  }
  // Only a real question costs budget; refused: no answer, nothing cached (the next call may ask).
  if (!mayAsk()) return null;
  const result = await callKaAction(workspace, ACTION, { categoryId: CARS_CATEGORY_ID, price });
  const answer = result.status === 'ok' ? parseMotorsFee(result.answer) : null;
  remember(key, answer, Date.now());
  return answer;
}

/** The synced shared general quota (summed goods and vehicle parts), or null without stats or a known limit. */
export function goodsQuotaOf(stats: StatsFile, catalog: Catalog): GoodsQuota | null {
  const usage = generalUsage(stats.quota);
  const limit = consumerGoodsLimit(catalog);
  return usage && limit ? { used: usage.used, limit: limit.limit, price: limit.price, label: usage.label } : null;
}

/** What Kleinanzeigen counts together: the cluster of the category's fee set (by name), the set id when it has no name. */
function countGroupOf(catalog: Catalog, category: string): string | null {
  const set = catalog.categories[category]?.insertion_fee;
  return set ? getInsertionFee(catalog, category)?.clusterName || set : null;
}

/** Ads of the same fee group as `category`, `except` left out: online now, and posted within the last 30 days. */
export function feeCountsOf(catalog: Catalog, items: AdListItem[], stats: StatsFile, category: string, except?: string, now = Date.now()): FeeCounts {
  const group = countGroupOf(catalog, category);
  const counts = { live: 0, recent: 0 };
  if (!group) return counts;
  const current = currentStats(stats);
  for (const item of items) {
    if (item.file === except || typeof item.category !== 'string' || countGroupOf(catalog, item.category) !== group) continue;
    if (isOnlineOnKA(item, current)) counts.live++;
    const created = item.created_on ? Date.parse(item.created_on) : NaN;
    if (item.id && !Number.isNaN(created) && now - created < RECENT_MS) counts.recent++;
  }
  return counts;
}

export interface FeeCheckInput { category?: string | null; price?: number | null; file?: string }

/** Does the check of this ad ask Kleinanzeigen live? Only cars with a price do (the one question the listing form asks). */
export function asksKleinanzeigen(catalog: Catalog, ad: FeeCheckInput): boolean {
  const category = typeof ad.category === 'string' ? ad.category : '';
  return typeof ad.price === 'number' && ad.price > 0 && feeGroupOf(catalog, category) === 'cars';
}

/** Fee notice of posting this ad new (null = free or unknown). Never throws. */
export async function checkAdFee(
  workspace: string,
  catalog: Catalog,
  items: AdListItem[],
  ad: FeeCheckInput,
  stats: StatsFile = loadStats(workspace),
  mayAsk: () => boolean = () => true,
): Promise<FeeNotice | null> {
  const live = asksKleinanzeigen(catalog, ad) ? await liveCarFee(workspace, stats.quota?.fetched_at ?? '', ad.price as number, mayAsk) : null;
  return ruleNoticeOf(catalog, items, stats, ad, live);
}

/** A listing an unattended run posts before the next ad is checked; `adds` = it is online besides the ones already counted. */
export interface PostedListing { category: string; adds: boolean }

/**
 * Notice from the rules, with Kleinanzeigen's live answer for a car when there is one (it wins on the price). `posted`:
 * listings the same run posted before this ad; each counts as posted in the last 30 days, and as online when it is a new listing.
 */
export function ruleNoticeOf(catalog: Catalog, items: AdListItem[], stats: StatsFile, ad: FeeCheckInput, live: LiveAnswer = null, posted: PostedListing[] = []): FeeNotice | null {
  if (live !== null && live !== 'free') return live;
  const category = typeof ad.category === 'string' ? ad.category : '';
  // A live „free“ overrules the help rule on the price; the count rules still apply.
  const price = live === 'free' ? 0 : ad.price;
  const counts = feeCountsOf(catalog, items, stats, category, ad.file);
  const group = countGroupOf(catalog, category);
  for (const p of posted) {
    if (!group || countGroupOf(catalog, p.category) !== group) continue;
    counts.recent++;
    if (p.adds) counts.live++;
  }
  return ruleFeeNotice(catalog, { category, price }, counts, goodsQuotaOf(stats, catalog));
}

const inputOf = (item: AdListItem): FeeCheckInput => ({ category: item.category, price: item.price, file: item.file });

/**
 * Notices of the `targets` a publish would post new, keyed by file. Cars ask Kleinanzeigen, one after another; `live()`
 * is the caller's rate limit, asked only on a cache miss (a refused question leaves the rule to decide).
 */
export async function feeNoticesOf(
  workspace: string, catalog: Catalog, listed: ListedAd[], targets: ListedAd[], live: () => boolean = () => true,
): Promise<Record<string, FeeNotice>> {
  const items = listed.map((ad) => ad.item);
  const stats = loadStats(workspace);
  const notices: Record<string, FeeNotice> = {};
  for (const { item } of targets) {
    const notice = await checkAdFee(workspace, catalog, items, inputOf(item), stats, live);
    if (notice) notices[item.file] = notice;
  }
  return notices;
}

/**
 * A paid ad a publish stops for. Goods and vehicle parts are left out (the quota gate `quota_full` handles them with its numbers).
 * Estimates from the local ad list (`approximate`: real estate and vehicles beyond the free count) are only hints for
 * an attended publish; an unattended one (the scheduler, `estimates`) cannot ask anybody and stops for them too.
 */
export interface FeeStop { ad: ListedAd; notice: FeeNotice }

export function feeStopsOf(targets: ListedAd[], notices: Record<string, FeeNotice>, { estimates = false } = {}): FeeStop[] {
  return targets.flatMap((ad) => {
    const notice = notices[ad.item.file];
    return notice && notice.reason !== 'quota-full' && (estimates || !notice.approximate) ? [{ ad, notice }] : [];
  });
}

/** „Porsche Cayman (9,99 €)“ or „Garage (19,99 €, geschätzt)“, the ads of a job log line. */
export const feeStopsText = (stops: FeeStop[]): string =>
  stops.map(({ ad, notice }) => {
    const parts = [notice.price, notice.approximate ? 'geschätzt' : null].filter(Boolean);
    return `${ad.item.title || '(Ohne Titel)'}${parts.length > 0 ? ` (${parts.join(', ')})` : ''}`;
  }).join(', ');
