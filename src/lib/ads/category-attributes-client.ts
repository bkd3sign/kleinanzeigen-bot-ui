// Client-side loader for /data/category_attributes.json (no Node.js dependencies)
import { shortKey, resolveAttributes, attrLabels } from './category-attributes';
import type { Catalog } from '@/types/catalog';

let cache: Catalog | null = null;
let pending: Promise<Catalog> | null = null;

/** The catalog's URL; the app version is the cache key (the catalog only changes with a release). */
export function catalogUrl(): string {
  return `/data/category_attributes.json?v=${process.env.NEXT_PUBLIC_APP_VERSION}`;
}

/** The catalog once loaded, for code that must decide synchronously (category change). */
export function loadedCatalog(): Catalog | null {
  return cache;
}

// One request for all callers: the file is large, so every caller waiting at the same time gets the
// same promise (and the same parsed object). A failed request is forgotten, the next call tries again.
export function loadCatalog(): Promise<Catalog> {
  if (cache) return Promise.resolve(cache);
  pending ??= (async () => {
    const res = await fetch(catalogUrl());
    cache = await res.json() as Catalog;
    return cache;
  })().finally(() => { pending = null; });
  return pending;
}

// Returns { attrShortKey: { apiValue: displayText } } for a given category.
// Used by AttributeChips to resolve display labels for stored API values.
export function buildAttrDisplayMap(
  categoryId: string,
  data: Catalog,
): Record<string, Record<string, string>> {
  const entry = data.categories[categoryId];
  if (!entry) return {};
  const map: Record<string, Record<string, string>> = {};

  for (const ref of entry.shared ?? []) {
    const sk = shortKey(ref);
    const opts = data.shared_attributes[ref]?.options;
    if (opts?.length) map[sk] = Object.fromEntries(opts.map((o) => [o.value, o.text]));
  }
  for (const attr of entry.attributes ?? []) {
    const sk = shortKey(attr.attribute_key);
    if (attr.options?.length) map[sk] = Object.fromEntries(attr.options.map((o) => [o.value, o.text]));
  }
  return map;
}

export interface AttrMeta {
  units: Record<string, string>;
  labels: Record<string, string>;
}

// Units and catalog labels (short keys) of a category's form fields; used by AttributeChips.
export function buildAttrMeta(categoryId: string, data: Catalog): AttrMeta {
  const entry = data.categories[categoryId];
  if (!entry) return { units: {}, labels: {} };
  const attrs = resolveAttributes(entry, data.shared_attributes, categoryId);
  const units: Record<string, string> = {};
  for (const a of attrs) if (a.unit) units[shortKey(a.key)] = a.unit;
  return { units, labels: attrLabels(attrs) };
}
