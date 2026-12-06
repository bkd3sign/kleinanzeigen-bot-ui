import type { SelectOption } from '@/types/ui';

/** Real options (the empty choice does not count) beyond this number get a search field in the list. */
export const SEARCH_THRESHOLD = 15;

export function isSearchable(options: SelectOption[]): boolean {
  return options.filter((o) => o.value !== '').length > SEARCH_THRESHOLD;
}

const fold = (s: string) => s.toLocaleLowerCase('de');

function matches(option: SelectOption, query: string): boolean {
  return option.value !== '' && fold(option.label).includes(query);
}

/**
 * The options to list for a search text. The empty choice and the selected option always stay, so the
 * current state of the field is never hidden by a filter.
 */
export function filterOptions(options: SelectOption[], query: string, value: string): SelectOption[] {
  const q = fold(query.trim());
  if (!q) return options;
  return options.filter((o) => o.value === '' || o.value === value || matches(o, q));
}

/** True when the search text matches at least one real option (selected or not). */
export function hasMatches(options: SelectOption[], query: string): boolean {
  const q = fold(query.trim());
  return !q || options.some((o) => matches(o, q));
}

/** Index of the first real option matching the search text, so Enter picks what the user typed for. */
export function firstMatchIndex(shown: SelectOption[], query: string): number {
  const q = fold(query.trim());
  const at = q ? shown.findIndex((o) => matches(o, q)) : -1;
  return at >= 0 ? at : 0;
}

/** Type-ahead on a list without search field: the next option whose label starts with the typed text. */
export function typeAheadIndex(options: SelectOption[], text: string, from: number): number {
  const t = fold(text);
  const n = options.length;
  for (let step = 1; step <= n; step++) {
    const i = (from + step) % n;
    if (options[i].value !== '' && fold(options[i].label).startsWith(t)) return i;
  }
  return -1;
}

export interface ListPlacement {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

const GAP = 4;
const EDGE = 8;
export const LIST_MAX_HEIGHT = 320;
const MIN_COMFORT = 200;

/**
 * Fixed placement of the list under the field, flipped above when the room below is too small and
 * the room above is bigger. `view` is the visible area (below the app header, above the keyboard).
 */
export function placeList(
  field: { left: number; top: number; bottom: number; width: number },
  view: { top: number; bottom: number; height: number },
): ListPlacement {
  const below = view.bottom - field.bottom - GAP - EDGE;
  const above = field.top - view.top - GAP - EDGE;
  const useBelow = below >= Math.min(LIST_MAX_HEIGHT, MIN_COMFORT) || below >= above;
  if (useBelow) {
    return { left: field.left, width: field.width, top: field.bottom + GAP, maxHeight: Math.max(0, Math.min(LIST_MAX_HEIGHT, below)) };
  }
  return { left: field.left, width: field.width, bottom: view.height - field.top + GAP, maxHeight: Math.max(0, Math.min(LIST_MAX_HEIGHT, above)) };
}
