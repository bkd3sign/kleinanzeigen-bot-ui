// A category that still has catalog children needs one more path segment for the bot. Downloaded ads and older files can end at such a
// parent (e.g. `161/405` + `typ_s: smartwatches`); the installed bot only accepts `161/405/smartwatches`, newer bots accept both.

import { INPUT_COMBOBOX_KEYS, shortKey } from './category-attributes';
import type { Catalog } from '@/types/catalog';

/** Last segments of the direct children of `category` in the catalog (empty for a leaf). */
function childSegments(catalog: Catalog, category: string): Set<string> {
  const prefix = `${category}/`;
  const out = new Set<string>();
  for (const id of Object.keys(catalog.categories)) {
    if (id.startsWith(prefix) && id.indexOf('/', prefix.length) === -1) out.add(id.slice(prefix.length));
  }
  return out;
}

/**
 * The category path with the picker value appended: the value of a required attribute of the category (matched by its short key, never a
 * brand field) that names one of the category's children. Leaves, unknown categories and unknown values come back unchanged.
 */
export function completeCategoryPath(
  category: string,
  attrs: Record<string, unknown> | null | undefined,
  catalog: Catalog | null | undefined,
): string {
  const entry = catalog?.categories[category];
  if (!catalog || !entry || !attrs) return category;

  const required = new Set<string>();
  for (const ref of entry.shared ?? []) if (catalog.shared_attributes[ref]?.required) required.add(shortKey(ref));
  for (const attr of entry.attributes ?? []) if (attr.required) required.add(shortKey(attr.attribute_key));
  const candidates = [...required].filter((key) => !INPUT_COMBOBOX_KEYS.has(key) && typeof attrs[key] === 'string' && attrs[key]);
  if (candidates.length === 0) return category;

  const children = childSegments(catalog, category);
  for (const key of candidates) {
    const value = attrs[key] as string;
    if (children.has(value)) return `${category}/${value}`;
  }
  return category;
}

/** Complete `ad.category` in place; true when it changed. The caller recomputes the content hash. */
export function completeAdCategory(ad: Record<string, unknown>, catalog: Catalog | null): boolean {
  if (typeof ad.category !== 'string' || !ad.special_attributes) return false;
  const next = completeCategoryPath(ad.category, ad.special_attributes as Record<string, unknown>, catalog);
  if (next === ad.category) return false;
  ad.category = next;
  return true;
}
