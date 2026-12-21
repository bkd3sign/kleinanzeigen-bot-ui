// Background fetch of Kleinanzeigen's price recommendation per online ad. The answer is stored in the `price-suggestions`
// dataset and reused until it is a week old or the request inputs of the ad change. It runs after a stats sync, never
// while a bot job holds the browser, and stops at the first sign that Kleinanzeigen cannot be asked.

import { createHash } from 'crypto';
import { setTimeout as sleep } from 'timers/promises';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { resolveArchiveDir } from '@/lib/bot/archive';
import { isWorkspaceJobRunning } from '@/lib/bot/jobs';
import { isQueueBusy } from '@/lib/bot/queue';
import { loadPriceComparison, priceAttributes } from '@/lib/ka/price';
import { loadSessionUserId } from '@/lib/ka/management-api';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { recordPriceSuggestion } from '@/lib/store/history';
import { checkKaAccount } from '@/lib/store/ka-account';
import { findAdFiles, readAd } from '@/lib/yaml/ads';
import type { Catalog } from '@/types/catalog';
import type { PriceSuggestion, StatsFile } from '@/types/stats';

/** A stored recommendation older than this is asked for again. */
export const SUGGESTION_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
/** Requests to Kleinanzeigen per run. */
export const MAX_PER_RUN = 5;
const PAUSE_MS = 1500;

/** The fields of an ad file the request depends on. */
export interface SuggestionAd {
  id: number;
  title: string;
  category: string;
  special_attributes: Record<string, unknown>;
  price: number;
}

/** Stable hash of what the request is made for: title, category and the attributes Kleinanzeigen is sent (never the price). */
export function priceInputKey(catalog: Catalog, ad: Pick<SuggestionAd, 'title' | 'category' | 'special_attributes'>): string {
  const attributes = Object.entries(priceAttributes(catalog, ad.category, ad.special_attributes)).sort(([a], [b]) => a.localeCompare(b));
  return createHash('sha1').update(JSON.stringify([ad.title.trim(), ad.category, attributes])).digest('hex').slice(0, 16);
}

/** Online ads with a price that have no up-to-date stored recommendation, oldest first; at most `limit`. */
export function dueAds(stats: StatsFile, ads: readonly SuggestionAd[], catalog: Catalog, now: number, limit: number, skip: (id: number, key: string) => boolean = () => false): Array<SuggestionAd & { key: string }> {
  return ads
    .flatMap((ad) => {
      const record = stats.ads[String(ad.id)];
      if (record?.current?.state !== 'active') return [];
      const key = priceInputKey(catalog, ad);
      const stored = record.price_suggestion;
      const fetched = stored ? Date.parse(stored.fetched_at) : NaN;
      const fresh = stored && stored.for_input === key && !Number.isNaN(fetched) && now - fetched <= SUGGESTION_MAX_AGE_MS;
      return fresh || skip(ad.id, key) ? [] : [{ ...ad, key, fetched: Number.isNaN(fetched) ? 0 : fetched }];
    })
    .sort((a, b) => a.fetched - b.fetched)
    .slice(0, limit)
    .map(({ fetched: _fetched, ...ad }) => ad);
}

/** Ads of the workspace that can be compared: published with an id, an offer, active, with a fixed or negotiable price. */
export function readSuggestionAds(workspace: string): SuggestionAd[] {
  const byId = new Map<number, SuggestionAd>();
  for (const file of findAdFiles(workspace, { excludeDirs: [resolveArchiveDir(workspace)] })) {
    let ad: Record<string, unknown>;
    try { ad = readAd(file); } catch { continue; }
    const price = typeof ad.price === 'number' ? ad.price : NaN;
    const priced = ad.price_type === undefined || ad.price_type === 'FIXED' || ad.price_type === 'NEGOTIABLE';
    if (typeof ad.id !== 'number' || byId.has(ad.id) || ad._parse_error || ad.active === false || ad.type === 'WANTED' || !priced || !(price > 0)) continue;
    byId.set(ad.id, {
      id: ad.id,
      title: typeof ad.title === 'string' ? ad.title : '',
      category: typeof ad.category === 'string' ? ad.category : '',
      special_attributes: ad.special_attributes && typeof ad.special_attributes === 'object' ? ad.special_attributes as Record<string, unknown> : {},
      price,
    });
  }
  return [...byId.values()];
}

// Ads Kleinanzeigen had no comparison for, per input: not asked again for a week (kept in memory only, never stored).
const noData = new Map<string, { key: string; at: number }>();
let formatChangeLogged = false;
const running = new Set<string>();

const browserBusy = (workspace: string) => isQueueBusy() || isWorkspaceJobRunning(workspace);

export type PriceRunOutcome = 'done' | 'busy' | 'stopped' | 'running';

/**
 * One run: asks Kleinanzeigen for the due ads (oldest first, a pause between calls) and stores each answer.
 * A busy browser or an unreachable Kleinanzeigen ends the run quietly (the next sync retries); no answer is
 * ever treated as a refusal here — the request layer keeps its own cooldown for real refusals.
 */
export async function runPriceSuggestions(workspace: string, options: { pauseMs?: number } = {}): Promise<PriceRunOutcome> {
  if (running.has(workspace)) return 'running';
  if (browserBusy(workspace)) return 'busy';
  const catalog = loadCatAttrsData();
  if (!catalog) return 'stopped';
  // Another Kleinanzeigen account than the stored history: nothing is asked or stored until the user chooses
  const otherAccount = () => checkKaAccount(workspace, loadSessionUserId(workspace)).then(check => check === 'account_changed');

  running.add(workspace);
  try {
    if (await otherAccount()) return 'stopped';
    const now = Date.now();
    const skip = (id: number, key: string) => {
      const seen = noData.get(`${workspace}:${id}`);
      return !!seen && seen.key === key && now - seen.at < SUGGESTION_MAX_AGE_MS;
    };
    // Every due ad is a candidate: one without a comparison (not-asked) costs no request and must not use up a slot.
    const due = dueAds(loadStats(workspace), readSuggestionAds(workspace), catalog, now, Number.POSITIVE_INFINITY, skip);
    let asked = 0;
    for (const ad of due) {
      if (asked >= MAX_PER_RUN) break;
      if (browserBusy(workspace)) return 'busy';
      if (asked > 0) await sleep(options.pauseMs ?? PAUSE_MS);
      const result = await loadPriceComparison(workspace, catalog, ad);
      if (result.status === 'not-asked') continue;
      asked += 1;
      if (result.status === 'no-data') {
        noData.set(`${workspace}:${ad.id}`, { key: ad.key, at: Date.now() });
        continue;
      }
      if (result.status === 'format-changed') {
        if (!formatChangeLogged) console.warn('[price-suggestions] Kleinanzeigen answered in an unknown format – stopping');
        formatChangeLogged = true;
        return 'stopped';
      }
      if (result.status !== 'ok') return 'stopped';
      const c = result.comparison;
      const suggestion: PriceSuggestion = {
        recommended: c.recommendedPrice,
        min: c.minTypicalRange,
        max: c.maxTypicalRange,
        offers: c.offers.length,
        for_input: ad.key,
        fetched_at: new Date().toISOString(),
      };
      // An ad that is gone from the synced list keeps no new recommendation
      if (!loadStats(workspace).ads[String(ad.id)]) continue;
      if (await otherAccount()) return 'stopped';
      await recordPriceSuggestion(workspace, ad.id, suggestion);
    }
    return 'done';
  } finally {
    running.delete(workspace);
  }
}

/** After a successful stats sync: start a run in the background. Never throws. */
export function schedulePriceSuggestions(workspace: string): void {
  runPriceSuggestions(workspace).catch((err) => console.error('[price-suggestions] run failed:', err));
}

/** Forget what the process remembers about one workspace (its history was cleared). */
export function forgetPriceSuggestionState(workspace: string): void {
  for (const key of noData.keys()) if (key.startsWith(`${workspace}:`)) noData.delete(key);
}

/** Test hook: forget what the process remembers between runs. */
export function resetPriceSuggestionState(): void {
  noData.clear();
  running.clear();
  formatChangeLogged = false;
}
