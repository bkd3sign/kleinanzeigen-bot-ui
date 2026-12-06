import fs from 'fs';
import path from 'path';

// Ads the bot downloaded without a predefined shipping option and the user has not reviewed yet.
// Kept out of the ad YAML so the bot never sees an unknown field.
const REVIEW_FILE = '.shipping-review.json';

interface ShippingReviewFile {
  ids: number[];
}

function readIds(workspace: string): number[] {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(workspace, REVIEW_FILE), 'utf-8'));
    if (parsed && typeof parsed === 'object' && 'ids' in parsed && Array.isArray(parsed.ids)) {
      return parsed.ids.filter((id): id is number => typeof id === 'number');
    }
  } catch { /* missing or corrupt → nothing pending */ }
  return [];
}

function writeIds(workspace: string, ids: number[]): void {
  const file: ShippingReviewFile = { ids };
  fs.writeFileSync(path.join(workspace, REVIEW_FILE), JSON.stringify(file), 'utf-8');
}

export function loadShippingReviewIds(workspace: string): Set<number> {
  return new Set(readIds(workspace));
}

/** The bot's fallback state: no predefined shipping option and direct purchase off. */
export function hasUnresolvedShipping(ad: Record<string, unknown>): boolean {
  const hasOptions = Array.isArray(ad.shipping_options) && ad.shipping_options.length > 0;
  return ad.sell_directly !== true && !hasOptions;
}

/** Set the review flag of each given ad (true = needs review, false = resolved). */
export function updateShippingReview(workspace: string, flags: Map<number, boolean>): void {
  if (flags.size === 0) return;
  const ids = new Set(readIds(workspace));
  let changed = false;
  for (const [id, needsReview] of flags) {
    if (needsReview === ids.has(id)) continue;
    if (needsReview) ids.add(id);
    else ids.delete(id);
    changed = true;
  }
  if (changed) writeIds(workspace, [...ids]);
}
