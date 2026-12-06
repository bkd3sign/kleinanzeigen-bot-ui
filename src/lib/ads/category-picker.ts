// State logic of the category picker: the same level walk as the AI (`category-steps.ts`), driven by
// the user. Pure functions so the UI stays a thin shell; only leaves can be applied.

import type { CatalogEntry } from '@/types/catalog';
import { leafIds, levelSegments, nextChoices, type CategoryChoice } from './category-steps';

/** Search never lists more leaves than this; the view reports how many were left out. */
export const MAX_SEARCH_RESULTS = 100;

export interface PickerCatalog {
  categories: Record<string, CatalogEntry>;
  leaves: string[];
}

export interface PickerState {
  /** ID prefix of the level being shown; '' is the first level. */
  within: string;
  /** Leaf chosen on this level (or in the search results), applied with „Übernehmen“. */
  pending: string | null;
  query: string;
}

export type PickerAction =
  | { type: 'open'; at: string }
  | { type: 'enter'; prefix: string }
  | { type: 'jump'; prefix: string }
  | { type: 'select'; leaf: string }
  | { type: 'back' }
  | { type: 'search'; query: string };

export const INITIAL_PICKER_STATE: PickerState = { within: '', pending: null, query: '' };

export function buildPickerCatalog(categories: Record<string, CatalogEntry>): PickerCatalog {
  return { categories, leaves: leafIds(categories) };
}

function choicesOf(catalog: PickerCatalog, within: string): CategoryChoice[] {
  return nextChoices(catalog.categories, catalog.leaves, within, levelSegments(within));
}

/** The part of the path `at` the catalog knows, one choice per level; a leaf ends it. */
function knownPath(catalog: PickerCatalog, at: string): CategoryChoice[] {
  const parts = at.split('/').filter(Boolean);
  const steps: CategoryChoice[] = [];
  let within = '';
  for (let i = 1; i <= parts.length; i++) {
    const prefix = parts.slice(0, i).join('/');
    const choice = choicesOf(catalog, within).find((c) => c.prefix === prefix);
    if (!choice) break;
    steps.push(choice);
    if (choice.leaf) break;
    within = prefix;
  }
  return steps;
}

/** The level that shows `at`: the deepest known level; a leaf opens its parent level with the leaf preselected. */
function levelFor(catalog: PickerCatalog, at: string): Pick<PickerState, 'within' | 'pending'> {
  const steps = knownPath(catalog, at);
  const last = steps.at(-1);
  if (last?.leaf) return { within: steps.at(-2)?.prefix ?? '', pending: last.leaf };
  return { within: last?.prefix ?? '', pending: null };
}

export function reducePicker(catalog: PickerCatalog, state: PickerState, action: PickerAction): PickerState {
  switch (action.type) {
    case 'open':
      return { ...levelFor(catalog, action.at), query: '' };
    case 'enter':
    case 'jump':
      return { within: action.prefix, pending: null, query: '' };
    case 'select':
      return { ...state, pending: action.leaf };
    case 'back':
      // With a search running, the first step back only clears it.
      if (state.query) return { ...state, query: '', pending: null };
      return { within: state.within.split('/').slice(0, -1).join('/'), pending: null, query: '' };
    case 'search':
      // A leaf chosen from other results must not be applied unseen.
      return action.query === state.query ? state : { ...state, query: action.query, pending: null };
  }
}

export interface SearchHit {
  leaf: string;
  /** The leaf's own name. */
  name: string;
  /** Names of the levels above it, top level first. */
  path: string[];
  /** 0 name starts with the query, 1 a word of it does, 2 name contains it, 3 only the path does. */
  rank: number;
}

export interface SearchGroup {
  /** First ID part: the top-level category the hits belong to. */
  topId: string;
  label: string;
  hits: SearchHit[];
}

export interface PickerSearch {
  query: string;
  groups: SearchGroup[];
  /** The shown hits in display order (group by group), the order the arrow keys walk. */
  flat: SearchHit[];
  /** All matches, shown or not. */
  total: number;
  /** Matches left out because of MAX_SEARCH_RESULTS. */
  hidden: number;
}

function rankOf(name: string, path: string[], q: string): number | null {
  const n = name.toLowerCase();
  if (n.startsWith(q)) return 0;
  if (n.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(q))) return 1;
  if (n.includes(q)) return 2;
  return path.some((part) => part.toLowerCase().includes(q)) ? 3 : null;
}

/**
 * Leaves matching the query, best first (rank, then alphabetical), cut at MAX_SEARCH_RESULTS and grouped by
 * top-level category; groups are ordered by their best hit. Null for an empty query.
 */
export function pickerSearch(catalog: PickerCatalog, query: string): PickerSearch | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const hits: SearchHit[] = [];
  for (const leaf of catalog.leaves) {
    const names = catalog.categories[leaf].category_name.split(' > ');
    const name = names.at(-1) ?? leaf;
    const path = names.slice(0, -1);
    const rank = rankOf(name, path, q);
    if (rank !== null) hits.push({ leaf, name, path, rank });
  }
  hits.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'de') || a.leaf.localeCompare(b.leaf));
  const shown = hits.slice(0, MAX_SEARCH_RESULTS);
  const groups = new Map<string, SearchGroup>();
  for (const hit of shown) {
    const topId = hit.leaf.split('/')[0];
    let group = groups.get(topId);
    if (!group) {
      const label = catalog.categories[topId]?.category_name.split(' > ')[0] ?? hit.path[0] ?? hit.name;
      group = { topId, label, hits: [] };
      groups.set(topId, group);
    }
    group.hits.push(hit);
  }
  const ordered = [...groups.values()];
  return {
    query,
    groups: ordered,
    flat: ordered.flatMap((group) => group.hits),
    total: hits.length,
    hidden: hits.length - shown.length,
  };
}

/** `text` cut into plain and matching parts (case-insensitive, every occurrence of the query). */
export function splitMatches(text: string, query: string): { text: string; match: boolean }[] {
  const q = query.trim().toLowerCase();
  const lower = text.toLowerCase();
  // Lower-casing that changes the length (rare letters) would shift the offsets: show the text plain.
  if (!q || lower.length !== text.length) return [{ text, match: false }];
  const parts: { text: string; match: boolean }[] = [];
  let from = 0;
  for (let at = lower.indexOf(q); at !== -1; at = lower.indexOf(q, from)) {
    if (at > from) parts.push({ text: text.slice(from, at), match: false });
    parts.push({ text: text.slice(at, at + q.length), match: true });
    from = at + q.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), match: false });
  return parts.length > 0 ? parts : [{ text, match: false }];
}

export interface SearchNav {
  /** The result that is highlighted afterwards. */
  active: string | null;
  action: 'select' | 'apply' | null;
  prevent: boolean;
}

/**
 * Keys in the search field while results are shown: arrows walk the results (wrapping), Enter marks the
 * highlighted one as pending, Enter on the pending one applies it. `flat` are the leaves in display order.
 */
export function searchNav(
  key: string,
  ctx: { flat: string[]; active: string | null; pending: string | null },
): SearchNav {
  const { flat, active, pending } = ctx;
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    if (flat.length === 0) return { active, action: null, prevent: false };
    const at = active === null ? -1 : flat.indexOf(active);
    const next = key === 'ArrowDown' ? (at + 1) % flat.length : at <= 0 ? flat.length - 1 : at - 1;
    return { active: flat[next], action: null, prevent: true };
  }
  if (key === 'Enter') {
    if (active !== null && active !== pending) return { active, action: 'select', prevent: true };
    return { active, action: pending !== null ? 'apply' : null, prevent: true };
  }
  return { active, action: null, prevent: false };
}

export type PickerKeyAction = 'open' | 'clear' | 'apply';

/**
 * What a key press does in the picker. Enter inside any of its inputs is always swallowed, so it can
 * never submit the surrounding ad form; on a button it stays the button's own click.
 */
export function pickerKey(
  key: string,
  ctx: { isOpen: boolean; hasValue: boolean; hasPending: boolean; onInput: boolean },
): { action: PickerKeyAction | null; prevent: boolean } {
  // Escape is the document listener's job (focus may be on the body).
  if (key === 'Enter') {
    if (!ctx.onInput) return { action: null, prevent: false };
    if (!ctx.isOpen) return { action: 'open', prevent: true };
    return { action: ctx.hasPending ? 'apply' : null, prevent: true };
  }
  if (!ctx.isOpen && key === 'ArrowDown') return { action: 'open', prevent: true };
  if (!ctx.isOpen && ctx.hasValue && (key === 'Backspace' || key === 'Delete')) return { action: 'clear', prevent: true };
  return { action: null, prevent: false };
}

/**
 * A request to open at a level (failed AI walk, suggestion chip). It is always consumed, but never
 * resets a panel the user already works in.
 */
export function resolveOpenRequest(
  signal: number | undefined,
  handled: number | undefined,
  isOpen: boolean,
): { handled: number | undefined; open: boolean } {
  if (signal === handled) return { handled, open: false };
  return { handled: signal, open: !isOpen };
}

/** Titles of the picker's columns, one per level; deeper levels reuse the last one. */
export const PICKER_COLUMN_TITLES = ['Hauptkategorie', 'Unterkategorie', 'Bereich / Typ', 'Rubrik / Detail'] as const;

export interface PickerColumnOption {
  prefix: string;
  label: string;
  /** The category itself when the option is a leaf; null when choosing it opens the next column. */
  leaf: string | null;
  /** Number of categories directly below a non-leaf option; null for a leaf. */
  count: number | null;
  /** On the shown path, or the pending leaf. */
  active: boolean;
}

export interface PickerColumn {
  title: string;
  options: PickerColumnOption[];
}

/** The columns for the state: the first level, then one per level of the path to `state.within`. */
export function pickerColumns(catalog: PickerCatalog, state: PickerState): PickerColumn[] {
  const path = knownPath(catalog, state.within);
  return ['', ...path.map((step) => step.prefix)].map((parent, level) => {
    const onPath = path[level]?.prefix;
    return {
      title: PICKER_COLUMN_TITLES[Math.min(level, PICKER_COLUMN_TITLES.length - 1)],
      options: choicesOf(catalog, parent).map(({ prefix, label, leaf }) => ({
        prefix,
        label,
        leaf,
        count: leaf ? null : choicesOf(catalog, prefix).length,
        active: prefix === onPath || (leaf !== null && leaf === state.pending),
      })),
    };
  });
}

export interface PickerSuggestion {
  /** Name of each level of the suggested path the catalog knows. */
  labels: string[];
  /** The category itself when the suggestion reaches a leaf, else null (a level to continue from). */
  leaf: string | null;
}

/** What a request to open at `at` (AI result, suggestion chip) suggests; null when the catalog knows nothing of it. */
export function pickerSuggestion(catalog: PickerCatalog, at: string): PickerSuggestion | null {
  const steps = knownPath(catalog, at);
  if (steps.length === 0) return null;
  return { labels: steps.map((step) => step.label), leaf: steps.at(-1)?.leaf ?? null };
}
