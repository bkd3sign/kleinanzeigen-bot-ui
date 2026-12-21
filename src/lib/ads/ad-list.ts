import path from 'path';
import { findAdFiles, readAd, writeAd } from '@/lib/yaml/ads';
import { readLastDownloadAll, resolveDownloadDir } from '@/lib/bot/hooks';
import { resolveArchiveDir } from '@/lib/bot/archive';
import { getFirstImage } from '@/lib/images/resolve';
import { toNFC } from '@/lib/images/normalize';
import { computeContentHash } from '@/lib/ads/content-hash';
import { loadCatAttrsData, translateAttrValues } from '@/lib/ads/normalize-attributes';
import { completeAdCategory } from './category-completion';
import { catalogIssues } from '@/lib/ads/catalog-check';
import { hasUnresolvedShipping, loadShippingReviewIds } from '@/lib/ads/shipping-review';
import { readKaDrafts } from '@/lib/ads/ka-drafts';
// LEGACY: category alias rewrite (see legacy/category-aliases.ts)
import { migrateLegacyCategoryAlias, userCategoryNames } from '@/lib/bot/legacy/category-aliases';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { adDefaultRepublicationInterval } from '@/lib/yaml/config';
import type { AdListItem } from '@/types/ad';

const attrNormalizedWorkspaces = new Set<string>();

export interface ListedAd {
  /** What `GET /api/ads` returns for the ad. */
  item: AdListItem;
  /** Absolute path of the ad file on disk (the list's `file` is NFC-normalised). */
  abs: string;
  /** The ad's YAML as stored on disk. */
  data: Record<string, unknown>;
}

/** `online_state`/`expires_on` as the bot's `sync-status` wrote them; an unquoted date in the YAML is read as a Date. */
function syncStatusFields(ad: Record<string, unknown>): Pick<AdListItem, 'online_state' | 'expires_on'> {
  const state = typeof ad.online_state === 'string' && ad.online_state.trim() ? ad.online_state.trim() : undefined;
  const raw = ad.expires_on;
  const expires = raw instanceof Date && !isNaN(raw.getTime()) ? raw.toISOString().slice(0, 10)
    : typeof raw === 'string' && raw.trim() ? raw.trim() : undefined;
  return { ...(state ? { online_state: state } : {}), ...(expires ? { expires_on: expires } : {}) };
}

/**
 * The ad list of a workspace: every ad file the bot's `ad_files` glob finds, one entry per Kleinanzeigen id
 * (ads/ wins over the transient copy in the download dir). Shared by `GET /api/ads` and the publish checks.
 * `migrate`: the list request also rewrites files (old category aliases, attribute normalisation); a publish check passes false.
 */
export function buildAdList(ws: string, options: { migrate: boolean }): { ads: ListedAd[]; legacyNotes: string[] } {
  const archiveDir = resolveArchiveDir(ws);
  const files = findAdFiles(ws);
  const lastDownload = readLastDownloadAll(ws);
  const onlineIds = lastDownload ? new Set(lastDownload.ids) : null;
  const shippingReviewIds = loadShippingReviewIds(ws);
  const kaDrafts = readKaDrafts(ws);
  // The bot's sync-status values are a fallback only while the own KA sync never ran: once it did, a missing entry means the ad is
  // no longer listed, and the values in the file are stale (publish and delete leave them as they were).
  const ownSyncRan = Boolean(loadStats(ws).last_updated);
  const ads: ListedAd[] = [];

  const needsAttrBackfill = options.migrate && !attrNormalizedWorkspaces.has(ws);
  // Mark immediately to prevent concurrent requests from running duplicate backfills
  if (needsAttrBackfill) attrNormalizedWorkspaces.add(ws);
  const catalog = loadCatAttrsData();
  const catDataForBackfill = needsAttrBackfill ? catalog : null;
  const attrNormalizeQueue: Array<{ filePath: string; ad: Record<string, unknown> }> = [];
  const legacyNotes: string[] = [];
  const userCategories = userCategoryNames(ws); // LEGACY: category aliases
  // Ads without their own interval are republished with the config default by the bot: list that value too.
  const defaultInterval = adDefaultRepublicationInterval(ws) ?? null;

  for (const filePath of files) {
    const ad = readAd(filePath);

    // Compute hash from original data BEFORE any mutation to avoid false "changed" flags
    const storedHash = (ad.content_hash as string) ?? null;
    const currentHash = storedHash ? computeContentHash(ad) : null;
    const isChanged = storedHash ? currentHash !== storedHash : false;

    if (options.migrate) {
      const oldAlias = migrateLegacyCategoryAlias(ad, isChanged, userCategories); // LEGACY: category aliases, see legacy/category-aliases.ts
      if (oldAlias) { try { writeAd(filePath, ad); legacyNotes.push(`[Kompatibilität] „${ad.title ?? path.basename(filePath)}“: veraltete Kategorie „${oldAlias}“ → ${ad.category as string}`); } catch { /* unwritable: bot reports the category */ } }
    }

    // A parent category that still needs its picker value (`161/405` + `typ_s`) gets it appended; an edited ad keeps its stored hash so it stays flagged.
    const categoryBefore = ad.category as string;
    if (options.migrate && catalog && completeAdCategory(ad, catalog)) {
      if (ad.content_hash && !isChanged) ad.content_hash = computeContentHash(ad);
      try {
        writeAd(filePath, ad);
        legacyNotes.push(`[Kompatibilität] „${ad.title ?? path.basename(filePath)}“: Kategorie ergänzt ${categoryBefore} → ${ad.category as string}`);
      } catch { /* unwritable: the bot reports the category */ }
    }

    // One-time backfill: translate downloaded API values to display text for text-search comboboxes
    if (needsAttrBackfill && catDataForBackfill && ad.special_attributes && ad.category) {
      const original = ad.special_attributes as Record<string, string>;
      const translated = translateAttrValues(original, String(ad.category), catDataForBackfill);
      if (Object.keys(translated).some(k => translated[k] !== original[k])) {
        ad.special_attributes = translated;
        // Keep hash in sync so the ad doesn't appear "changed" after normalization
        if (ad.content_hash) ad.content_hash = computeContentHash(ad);
        attrNormalizeQueue.push({ filePath, ad: { ...ad } });
      }
    }
    const adDir = path.dirname(filePath);
    const images = (ad.images as string[]) ?? [];
    const relFile = toNFC(path.relative(ws, filePath));
    const sync = syncStatusFields(ad);

    const item = {
      id: ad.id ?? null,
      title: ad.title ?? '',
      price: ad.price ?? null,
      price_type: ad.price_type ?? null,
      active: ad.active ?? true,
      type: ad.type ?? 'OFFER',
      category: ad.category ?? null,
      images: images.length,
      first_image: getFirstImage(adDir, images),
      created_on: ad.created_on ?? null,
      updated_on: ad.updated_on ?? null,
      repost_count: ad.repost_count ?? 0,
      republication_interval: ad.republication_interval ?? defaultInterval,
      shipping_type: ad.shipping_type ?? null,
      shipping_options: (ad.shipping_options as string[] | undefined) ?? null,
      auto_price_reduction: ad.auto_price_reduction ?? null,
      price_reduction_count: ad.price_reduction_count ?? 0,
      has_description: Boolean(ad.description),
      is_changed: isChanged,
      is_orphaned: onlineIds !== null && ad.id != null && !onlineIds.has(ad.id as number),
      is_online: onlineIds !== null && ad.id != null && onlineIds.has(ad.id as number),
      is_archived: filePath.startsWith(archiveDir + path.sep),
      // Flag from the bot's warning, shown only while the YAML is still in the fallback state.
      needs_shipping_review: typeof ad.id === 'number' && shippingReviewIds.has(ad.id) && hasUnresolvedShipping(ad),
      catalog_issues: catalog ? catalogIssues(ad, catalog) : undefined,
      file: relFile,
      // The ad lies as a draft on Kleinanzeigen until it is published (then it has an id).
      ...(ad.id == null && kaDrafts[relFile] ? { ka_draft: kaDrafts[relFile] } : {}),
      // expires_on always: per-ad expiry fallback even after the own sync ran (an ad it does not list may still
      // have a bot-written end date). online_state stays gated: a stale state must not mark a deleted ad online.
      ...(sync.expires_on ? { expires_on: sync.expires_on } : {}),
      ...(!ownSyncRan && sync.online_state ? { online_state: sync.online_state } : {}),
    };
    // The JSON nulls where AdListItem has optional fields are what the client has always received.
    ads.push({ item: item as unknown as AdListItem, abs: filePath, data: ad });
  }

  // Write back all attribute-normalized files (one-time per workspace session)
  for (const { filePath, ad } of attrNormalizeQueue) {
    try { writeAd(filePath, ad); } catch { /* skip unwritable files */ }
  }

  // Deduplicate by ID: during download --ads=all the bot creates files in
  // the download dir before the hook removes the ads/ copy. Prefer ads/ version
  // (has local fields like auto_price_reduction, republication_interval etc.).
  const downloadDir = resolveDownloadDir(ws);
  const downloadDirRel = path.relative(ws, downloadDir) + path.sep;
  const seenIds = new Map<number, number>(); // id → index in deduped
  const deduped: ListedAd[] = [];
  for (const entry of ads) {
    const id = entry.item.id as number | null | undefined;
    if (id === null || id === undefined) {
      deduped.push(entry);
      continue;
    }
    const existing = seenIds.get(id);
    if (existing === undefined) {
      seenIds.set(id, deduped.length);
      deduped.push(entry);
    } else if (!entry.item.file.startsWith(downloadDirRel)) {
      // ads/ version found after download-dir version — replace
      deduped[existing] = entry;
    }
    // download-dir duplicate of already-seen ads/ entry → skip
  }

  return { ads: deduped, legacyNotes };
}
