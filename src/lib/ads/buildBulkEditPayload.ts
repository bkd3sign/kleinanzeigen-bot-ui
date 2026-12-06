import { allCarriersOf } from '@/lib/shipping';
import { isPriceShown, isShippingShown, priceTypeOptions } from '@/lib/ads/category-rules';
import type { AdListItem } from '@/types/ad';
import type { CategoryRules } from '@/types/catalog';

export type BulkPriceType = 'FIXED' | 'NEGOTIABLE' | 'GIVE_AWAY';
export type BulkShippingChoice = 'PICKUP' | 'S' | 'M' | 'L';
export type BulkIntervalPreset = 7 | 14 | 21 | 28 | 'CUSTOM';

export interface BulkEditOptions {
  priceType: BulkPriceType | null;
  /** Percentage adjustment applied to each ad's current price (e.g. -10 = -10%). */
  priceAdjust: number | null;
  /** Absolute price override — all selected ads get exactly this price. */
  absolutePrice: number | null;
  shippingChoice: BulkShippingChoice | null;
  aprEnabled: boolean | null;
  aprStrategy: 'PERCENTAGE' | 'FIXED' | null;
  aprAmount: number | null;
  aprMinPrice: number | null;
  intervalPreset: BulkIntervalPreset | null;
  customInterval: string;
  updatePriceOnUpdate: boolean | null;
}

/** What the ad's category rule set does not allow of the bulk change (skipped for that ad, reported to the user). */
export interface BulkBlocked {
  price: boolean;
  priceType: boolean;
  shipping: boolean;
}

export function bulkEditBlocked(opts: BulkEditOptions, rules: CategoryRules | null): BulkBlocked {
  const priceEdit = opts.priceType !== null || opts.priceAdjust !== null || opts.absolutePrice !== null;
  const typeAllowed = opts.priceType === null || priceTypeOptions(rules, [{ value: opts.priceType }]).length > 0;
  return {
    price: priceEdit && !isPriceShown(rules),
    priceType: opts.priceType !== null && !typeAllowed,
    shipping: opts.shippingChoice !== null && !isShippingShown(rules),
  };
}

/** The ad's changes: what its category rule set forbids (no price, a price type it lacks, no Versand) is left out. */
export function buildBulkEditPayload(
  ad: Pick<AdListItem, 'price' | 'auto_price_reduction'>,
  opts: BulkEditOptions,
  rules: CategoryRules | null = null,
): Record<string, unknown> {
  const blocked = bulkEditBlocked(opts, rules);
  const {
    priceAdjust,
    absolutePrice,
    aprEnabled,
    aprStrategy,
    aprAmount,
    aprMinPrice,
    intervalPreset,
    customInterval,
    updatePriceOnUpdate,
  } = opts;
  const priceType = blocked.price || blocked.priceType ? null : opts.priceType;
  const shippingChoice = blocked.shipping ? null : opts.shippingChoice;

  const payload: Record<string, unknown> = {};

  if (priceType !== null) {
    payload.price_type = priceType;
    // The bot rejects any price on GIVE_AWAY ads (even 0): null clears it.
    if (priceType === 'GIVE_AWAY') payload.price = null;
  }

  // Absolute price takes precedence over percentage adjustment.
  // Both are skipped for GIVE_AWAY, which has no price, and where the category has no price.
  if (opts.priceType !== 'GIVE_AWAY' && !blocked.price) {
    if (absolutePrice !== null && absolutePrice >= 0) {
      payload.price = absolutePrice;
    } else if (priceAdjust !== null && ad.price != null && ad.price > 0) {
      payload.price = Math.max(0, Math.round(ad.price * (1 + priceAdjust / 100)));
    }
  }

  if (shippingChoice !== null) {
    if (shippingChoice === 'PICKUP') {
      payload.shipping_type = 'PICKUP';
      payload.shipping_options = [];
      payload.shipping_costs = null;
    } else {
      payload.shipping_type = 'SHIPPING';
      payload.shipping_options = allCarriersOf(shippingChoice);
      payload.shipping_costs = null;
    }
  }

  const hasAprChange = aprEnabled !== null || updatePriceOnUpdate !== null
    || aprStrategy !== null || aprAmount !== null || aprMinPrice !== null;
  if (hasAprChange) {
    const existing = ad.auto_price_reduction ?? { enabled: false };
    const merged = { ...existing };
    if (aprEnabled !== null) merged.enabled = aprEnabled;
    if (updatePriceOnUpdate !== null) merged.on_update = updatePriceOnUpdate;
    if (aprStrategy !== null) merged.strategy = aprStrategy;
    if (aprAmount !== null) merged.amount = aprAmount;
    if (aprMinPrice !== null) merged.min_price = aprMinPrice;
    payload.auto_price_reduction = merged;
  }

  if (intervalPreset !== null) {
    if (intervalPreset === 'CUSTOM') {
      const v = parseInt(customInterval, 10);
      if (!isNaN(v) && v > 0) payload.republication_interval = v;
    } else {
      payload.republication_interval = intervalPreset;
    }
  }

  return payload;
}

export interface BulkEditCounts {
  total: number;
  /** Ads that got a non-empty update. */
  updated: number;
  failed: number;
  /** Ads whose category blocked part or all of the edit. */
  skipped: number;
  skippedWhat: string[];
  firstReason?: string;
}

/** The toast after a bulk edit: an ad the category blocks entirely is skipped, never counted as updated. */
export function bulkEditSummary(c: BulkEditCounts): { kind: 'success' | 'info' | 'error'; text: string } {
  const ads = (n: number) => `${n} Anzeige${n === 1 ? '' : 'n'}`;
  const why = `(Kategorie ohne ${c.skippedWhat.join('/')})`;
  const reason = c.firstReason ? ` (${c.firstReason})` : '';
  if (c.failed > 0) {
    if (c.updated === 0) return { kind: 'error', text: `Keine Anzeige konnte gespeichert werden${reason}` };
    const skipNote = c.skipped > 0 ? `, ${c.skipped} übersprungen ${why}` : '';
    return { kind: 'info', text: `${c.updated} von ${c.total} gespeichert – ${c.failed} Fehler${reason}${skipNote}` };
  }
  if (c.skipped === 0) return { kind: 'success', text: `${ads(c.updated)} aktualisiert` };
  if (c.updated === 0) return { kind: 'info', text: `Nichts geändert – ${ads(c.skipped)} übersprungen ${why}` };
  return { kind: 'info', text: `${ads(c.updated)} aktualisiert, ${c.skipped} übersprungen ${why}` };
}
