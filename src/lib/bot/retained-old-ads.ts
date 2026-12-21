import { dataset } from '@/lib/store/dataset';
import { updateWithLegacy } from '@/lib/store/legacy/dual-write';
import type { RetainedOldAd, RetainedOldAdReminder } from '@/types/bot';
import { BOT_LINE_START, BOT_NAME } from '@/lib/bot/batch-result';

// The bot keeps the old ad of a republish (delete_old_ads: AFTER_PUBLISH) until the replacement is confirmed active, and logs it.
const KEPT_DE = new RegExp(String.raw`${BOT_LINE_START}Alte Anzeige (\d+) für ${BOT_NAME} bleibt erhalten: Ersatzanzeige (\d+) ist nicht als aktiv bestätigt\.\s*$`, 'gm');
const KEPT_EN = new RegExp(String.raw`${BOT_LINE_START}Keeping old ad (\d+) for ${BOT_NAME}: replacement ad (\d+) is not confirmed active\.\s*$`, 'gm');

/**
 * Old ads a publish run kept online, with their replacement id. A line without a replacement id (`None`), or with the old id as
 * replacement (the bot's guard against deleting the only copy), is skipped.
 */
export function parseRetainedOldAds(output: string, at = new Date().toISOString()): RetainedOldAd[] {
  return [...output.matchAll(KEPT_DE), ...output.matchAll(KEPT_EN)]
    .filter((m) => m[1] !== m[3])
    .map((m) => ({ old_id: Number(m[1]), new_id: Number(m[3]), title: m[2], at }));
}

/** The retained old ads of a workspace still waiting for their reminder; empty when nothing is stored. */
export function readPendingReplacements(workspace: string): RetainedOldAd[] {
  return dataset<RetainedOldAd[]>('pending-replacements', workspace).read() ?? [];
}

/** Add what a run kept; a later run for the same old ad replaces its entry. */
export async function addPendingReplacements(workspace: string, items: RetainedOldAd[]): Promise<void> {
  if (items.length === 0) return;
  const olds = new Set(items.map((item) => item.old_id));
  await updateWithLegacy<RetainedOldAd[]>('pending-replacements', workspace, (cur) => [...(cur ?? []).filter((item) => !olds.has(item.old_id)), ...items]);
}

/** KA state and link per ad id, as the own sync last saw them. */
export interface KnownKaAds {
  /** When the own sync ran (ISO); null before the first one. */
  syncedAt: string | null;
  ads: Record<string, { state: string; url?: string | null }>;
}

/** Entries whose old ad Kleinanzeigen no longer lists (in a sync after the run) are done: the user or the bot deleted it. */
export function prunePendingReplacements(pending: RetainedOldAd[], known: KnownKaAds): RetainedOldAd[] {
  const synced = known.syncedAt ? Date.parse(known.syncedAt) : NaN;
  return pending.filter((item) => Number.isNaN(synced) || synced < Date.parse(item.at) || String(item.old_id) in known.ads);
}

const LISTED = new Set(['active', 'paused']);

/** Reminders to delete the old copy: the replacement is active now and the old ad is still listed. */
export function dueReminders(pending: RetainedOldAd[], known: KnownKaAds): RetainedOldAdReminder[] {
  return pending
    .filter((item) => known.ads[String(item.new_id)]?.state === 'active' && LISTED.has(known.ads[String(item.old_id)]?.state ?? ''))
    .map((item) => ({ ...item, old_url: known.ads[String(item.old_id)]?.url ?? null }));
}

/** Write the pending list back when pruning dropped entries. */
export async function savePrunedReplacements(workspace: string, before: RetainedOldAd[], after: RetainedOldAd[]): Promise<void> {
  if (after.length !== before.length) await updateWithLegacy<RetainedOldAd[]>('pending-replacements', workspace, () => after);
}
