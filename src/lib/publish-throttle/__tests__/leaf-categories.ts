import { readFileSync } from 'fs';
import type { Catalog } from '@/types/catalog';
import { requiredMissing } from '@/lib/ads/attribute-checks';
import { catalogIssues } from '@/lib/ads/catalog-check';
import { shortKey } from '@/lib/ads/category-attributes';
import { leafIds } from '@/lib/ads/category-steps';
import { countsAgainstQuota } from '@/lib/ads/quota-view';
import { getInsertionFee } from '@/lib/ads/insertion-fee';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;

export interface CleanCategory {
  category: string;
  special_attributes?: Record<string, string>;
}

/** Fills every required attribute with its first option (or a number) so the catalog accepts the ad as complete. */
function completed(category: string): CleanCategory {
  const special_attributes: Record<string, string> = {};
  for (const attr of requiredMissing({ category }, catalog)) {
    special_attributes[shortKey(attr.key)] = attr.options?.[0]?.value ?? '1000';
    if (attr.yearKey) special_attributes[shortKey(attr.yearKey)] = attr.yearOptions?.[0]?.value ?? '2020';
  }
  return Object.keys(special_attributes).length > 0 ? { category, special_attributes } : { category };
}

/** The `special_attributes` that make an ad of this category complete for the catalog (empty object when it needs none). */
export const requiredAttributesOf = (category: string): Record<string, string> => completed(category).special_attributes ?? {};
/** First leaf category that passes `accept` and that the catalog accepts as complete once its required attributes are filled. */
function cleanLeafWhere(accept: (id: string) => boolean): CleanCategory {
  for (const id of leafIds(catalog.categories)) {
    if (!accept(id)) continue;
    const candidate = completed(id);
    if (catalogIssues(candidate, catalog).length === 0) return candidate;
  }
  throw new Error('no suitable leaf category in the catalog');
}

/** A category whose ads count against the general quota. */
export const goodsLeaf = (): CleanCategory => cleanLeafWhere((id) => countsAgainstQuota(catalog, id));

/** A category of the car fee cluster (its ads never count against the general quota). */
export const carLeaf = (): CleanCategory => cleanLeafWhere((id) => getInsertionFee(catalog, id)?.clusterName === 'Autos');
