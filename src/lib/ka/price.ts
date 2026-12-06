// Kleinanzeigen's price comparison of active offers (the listing form's
// `postListingWeb.suggestions.getPriceRecommendations` action), read with the stored session cookies.
// Works for every category. The answer may be devalue-encoded like the category suggestions.

import { z } from 'zod';
import { callKaAction, decodeFlatAnswer } from './action';
import {
  INPUT_COMBOBOX_KEYS, attrBase, optionMatches, resolveAttributes, shortKey, type ResolvedAttribute,
} from '@/lib/ads/category-attributes';
import type { Catalog } from '@/types/catalog';
import { getCategoryRules, isPriceShown } from '@/lib/ads/category-rules';
import type { PriceComparison, PriceComparisonResult } from '@/types/price-comparison';

const ACTION = 'postListingWeb.suggestions.getPriceRecommendations';

/** What the action wants: numeric category id and attributes keyed `<namespace>.<name>` without type suffix. */
export interface PriceRequest {
  title: string;
  categoryId: number;
  attributes: Record<string, string>;
}

/** The numeric segment a category path ends on (`161/173/apple` → 173); null for a path without one. */
export function priceCategoryId(category: string): number | null {
  const numeric = category.split('/').filter((s) => /^\d+$/.test(s));
  const last = numeric[numeric.length - 1];
  return last === undefined ? null : Number(last);
}

/** `handy_telekom.art_s__v2` → `handy_telekom.art`. */
function requestKey(fullKey: string): string {
  const dot = fullKey.indexOf('.');
  return `${fullKey.slice(0, dot)}.${attrBase(fullKey)}`;
}

/** Brand fields are stored as display text: Kleinanzeigen wants the option value (`BMW` → `bmw`). */
function optionValue(attr: ResolvedAttribute, stored: string): string {
  if (!INPUT_COMBOBOX_KEYS.has(shortKey(attr.key))) return stored;
  return attr.options?.find((o) => optionMatches(attr.key, [o], stored))?.value ?? stored;
}

/**
 * The ad's attributes of this category as the action takes them. Only attributes the catalog lists for the
 * category and that carry a namespace are sent; stored values may be under their short or full key.
 */
export function priceAttributes(catalog: Catalog, category: string, values: Record<string, unknown>): Record<string, string> {
  const entry = catalog.categories[category];
  if (!entry) return {};
  const stored = new Map<string, string>();
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === undefined || value === '') continue;
    stored.set(shortKey(key), String(value));
  }
  const result: Record<string, string> = {};
  for (const attr of resolveAttributes(entry, catalog.shared_attributes, category)) {
    for (const key of [attr.key, attr.yearKey]) {
      if (!key?.includes('.')) continue;
      const value = stored.get(shortKey(key));
      if (value !== undefined) result[requestKey(key)] = key === attr.key ? optionValue(attr, value) : value;
    }
  }
  return result;
}

const offerSchema = z.object({
  title: z.string(),
  price: z.number(),
  creationDate: z.string().nullish(),
  locationCity: z.string().nullish(),
  attributes: z.array(z.record(z.string(), z.unknown())).nullish(),
});

const answerSchema = z.object({
  recommendedPrice: z.number().nullable(),
  minTypicalRange: z.number().nullable(),
  maxTypicalRange: z.number().nullable(),
  priceRange: z.array(z.object({ price: z.number(), count: z.number() })),
  ads: z.array(z.unknown()),
});

/** The comparison from a raw answer (flat or already an object); `null` when its shape is not the known one, `'no-data'` when it is empty. */
export function parsePriceComparison(answer: unknown): PriceComparison | 'no-data' | null {
  const parsed = answerSchema.safeParse(Array.isArray(answer) ? decodeFlatAnswer(answer) : answer);
  if (!parsed.success) return null;
  const { recommendedPrice, minTypicalRange, maxTypicalRange, priceRange, ads } = parsed.data;
  // Kleinanzeigen has nothing to compare (no comparable offers answers null figures with empty lists): no data,
  // not a changed format.
  if (priceRange.length === 0 || ads.length === 0) return 'no-data';
  // Real buckets and offers without figures are a real break of the shape.
  if (recommendedPrice === null || minTypicalRange === null || maxTypicalRange === null) return null;
  const offers = ads.flatMap((raw) => {
    const ad = offerSchema.safeParse(raw);
    if (!ad.success) return [];
    const condition = (ad.data.attributes ?? [])
      .flatMap((a) => Object.entries(a))
      .find(([key, value]) => attrBase(key) === 'condition' && typeof value === 'string');
    return [{
      title: ad.data.title,
      price: ad.data.price,
      city: ad.data.locationCity ?? null,
      date: ad.data.creationDate ?? null,
      condition: (condition?.[1] as string | undefined) ?? null,
    }];
  });
  return { recommendedPrice, minTypicalRange, maxTypicalRange, buckets: priceRange, offers };
}

/** Ask Kleinanzeigen for the price comparison with the workspace's stored session. Never throws. */
export async function fetchPriceComparison(workspace: string, request: PriceRequest): Promise<PriceComparisonResult> {
  const result = await callKaAction(workspace, ACTION, { ...request, posterType: 'PRIVATE' });
  if (result.status !== 'ok') return { status: result.status === 'busy' ? 'unreachable' : result.status };
  let comparison: PriceComparison | 'no-data' | null;
  try {
    comparison = parsePriceComparison(result.answer);
  } catch {
    comparison = null;
  }
  if (comparison === null) {
    console.warn('[ka] price comparison answer has an unexpected shape');
    return { status: 'format-changed' };
  }
  return comparison === 'no-data' ? { status: 'no-data' } : { status: 'ok', comparison };
}

/**
 * Comparison for an ad's title, category and attributes (route and generator share it). `not-asked` without a
 * title or numeric category id, and for categories whose rules hide the price: there is nothing to compare.
 */
export async function loadPriceComparison(
  workspace: string,
  catalog: Catalog,
  ad: { title: string; category: string; special_attributes?: Record<string, unknown> | null },
): Promise<PriceComparisonResult> {
  const title = ad.title.trim();
  const categoryId = priceCategoryId(ad.category);
  if (!title || categoryId === null || !isPriceShown(getCategoryRules(catalog, ad.category))) return { status: 'not-asked' };
  return fetchPriceComparison(workspace, {
    title,
    categoryId,
    attributes: priceAttributes(catalog, ad.category, ad.special_attributes ?? {}),
  });
}
