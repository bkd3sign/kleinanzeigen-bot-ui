import type { Catalog } from '@/types/catalog';
import { resolveAttributes, attrLabels, carryOverAttributes, carryOverNotice } from './category-attributes';
import { pinnedAttributes } from './attribute-answers';

export interface CategoryChangePlan {
  /** Attributes of the new category: what fits from the old one, plus the values the new category fixes. */
  values: Record<string, string>;
  /** Toast text naming the removed values; null when everything fit. */
  notice: string | null;
  /** State to restore when the user undoes the change. */
  undo: { category: string; values: Record<string, string> };
}

/**
 * What a category change by the user does to the attributes. Fields the new category fixes (one option: 161/173/apple → Apple) always get
 * that value and are never reported as removed. Null when default handling is right (no values to carry over and nothing fixed, or a deeper
 * level of the same branch). A new category without attributes removes every value (derived keys excepted).
 */
export function planCategoryChange(
  catalog: Catalog,
  prev: string,
  next: string,
  prevValues: Record<string, string>,
): CategoryChangePlan | null {
  const nextEntry = catalog.categories[next];
  if (!nextEntry || next === prev) return null;
  const nextAttrs = resolveAttributes(nextEntry, catalog.shared_attributes, next);
  const pinned = pinnedAttributes(nextAttrs);
  const undo = { category: prev, values: prevValues };
  const deeper = !!prev && next.startsWith(`${prev}/`);

  if (!prev || deeper || Object.keys(prevValues).length === 0) {
    if (Object.keys(pinned).length === 0) return null;
    return { values: { ...(deeper ? prevValues : {}), ...pinned }, notice: null, undo };
  }

  const { values, dropped } = carryOverAttributes(prevValues, nextAttrs);
  const prevEntry = catalog.categories[prev];
  const labels = prevEntry ? attrLabels(resolveAttributes(prevEntry, catalog.shared_attributes, prev)) : {};
  const removed = dropped.filter((k) => !(k in pinned));
  return { values: { ...values, ...pinned }, notice: carryOverNotice(removed, labels), undo };
}
