import { getSetting, updateSetting } from '@/lib/store/settings';

// Ads the bot downloaded without a predefined shipping option and the user has not reviewed yet.
// Kept out of the ad YAML so the bot never sees an unknown field.
const REVIEW_KEY = 'shipping.reviewIds';

export function loadShippingReviewIds(workspace: string): Set<number> {
  return new Set(getSetting<number[]>(workspace, REVIEW_KEY));
}

/** The bot's fallback state: no predefined shipping option and direct purchase off. */
export function hasUnresolvedShipping(ad: Record<string, unknown>): boolean {
  const hasOptions = Array.isArray(ad.shipping_options) && ad.shipping_options.length > 0;
  return ad.sell_directly !== true && !hasOptions;
}

/** Set the review flag of each given ad (true = needs review, false = resolved). */
export async function updateShippingReview(workspace: string, flags: Map<number, boolean>): Promise<void> {
  if (flags.size === 0) return;
  await updateSetting<number[]>(workspace, REVIEW_KEY, (current) => {
    const ids = new Set(current);
    for (const [id, needsReview] of flags) {
      if (needsReview) ids.add(id);
      else ids.delete(id);
    }
    // Nothing changed: no write
    return ids.size === current.length && current.every((id) => ids.has(id)) ? undefined : [...ids];
  });
}
