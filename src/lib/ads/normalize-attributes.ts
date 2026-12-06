// Translates internal API values to display text for attributes the bot sets via a text-search input combobox: the handler types the
// value as search text, so "jack_jones" would not match "Jack & Jones" and the YAML must store the display text.
// Scope: only brand_s and marke_s; all other attributes use button/select comboboxes (or condition_s' own handler) and need the API value.

import path from 'path';
import { readFileSync, existsSync } from 'fs';
import { shortKey, INPUT_COMBOBOX_KEYS } from './category-attributes';
import type { Catalog, CatalogOption } from '@/types/catalog';

export { INPUT_COMBOBOX_KEYS };

let _cached: Catalog | null | undefined;

export function loadCatAttrsData(): Catalog | null {
  if (_cached !== undefined) return _cached ?? null;
  const p = path.join(process.cwd(), 'public', 'data', 'category_attributes.json');
  if (!existsSync(p)) { _cached = null; return null; }
  try { _cached = JSON.parse(readFileSync(p, 'utf-8')) as Catalog; } catch { _cached = null; }
  return _cached ?? null;
}

const normAttr = (s: string) => s.replace(/_+/g, ' ').trim().toLowerCase();

// True when this attribute uses a text-search input combobox AND has at least one option where normalize(value) differs from
// normalize(text): it must be a known text-search field (brand_s / marke_s) and the mismatch must exist.
export function needsDisplayText(attrShortKey: string, options: CatalogOption[]): boolean {
  if (!INPUT_COMBOBOX_KEYS.has(attrShortKey)) return false;
  return options.some(o => normAttr(o.value) !== normAttr(o.text));
}

// Translate API values → display text for text-search combobox attributes in a category.
// Pass-through for all other attributes (button/select — they need API values).
export function translateAttrValues(
  attrs: Record<string, string>,
  category: string,
  catAttrsData: Catalog,
): Record<string, string> {
  const catEntry = catAttrsData.categories[category];
  if (!catEntry) return attrs;

  const result = { ...attrs };
  const sa = catAttrsData.shared_attributes;

  for (const ref of catEntry.shared ?? []) {
    const def = sa[ref];
    if (!def?.options?.length) continue;
    const sk = shortKey(ref);
    if (!needsDisplayText(sk, def.options) || !result[sk]) continue;
    const match = def.options.find(o => o.value === result[sk]);
    if (match) result[sk] = match.text;
  }

  for (const attr of catEntry.attributes ?? []) {
    if (!attr.options?.length) continue;
    const sk = shortKey(attr.attribute_key);
    if (!needsDisplayText(sk, attr.options) || !result[sk]) continue;
    const match = attr.options.find(o => o.value === result[sk]);
    if (match) result[sk] = match.text;
  }

  return result;
}
