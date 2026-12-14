import type { WidgetMeta } from './widget-types';

/** The ids of every widget family in the catalog, in catalog order. */
export function catalogFamilies(widgets: readonly WidgetMeta[]): string[] {
  return [...new Set(widgets.map((widget) => widget.family))];
}

/**
 * The family ids of a stored seen list: a former id (`formerIds`) counts as its renamed family; unknown ids and
 * anything that is not a string are dropped.
 */
export function normalizeSeen(raw: unknown, widgets: readonly WidgetMeta[]): string[] {
  if (!Array.isArray(raw)) return [];
  const familyById = new Map(widgets.flatMap((w) => (w.formerIds ?? []).map((old) => [old, w.family] as const)));
  for (const w of widgets) familyById.set(w.id, w.family);
  const seen = new Set<string>();
  for (const id of raw) {
    const family = typeof id === 'string' ? familyById.get(id) : undefined;
    if (family !== undefined) seen.add(family);
  }
  return [...seen];
}

/** The families of the catalog that are not in `seen` yet. */
export function unseenFamilies(seen: readonly string[], widgets: readonly WidgetMeta[]): string[] {
  const known = new Set(seen);
  return catalogFamilies(widgets).filter((family) => !known.has(family));
}
