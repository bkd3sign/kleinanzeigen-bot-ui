// Kleinanzeigen's category suggestions for a title (the listing form's `postListingWeb.suggestions.getCategorySuggestions` action), read with
// the stored session cookies. The answer is a devalue-style flat array (entry 0 is the root, numbers inside objects/arrays are indices).
// Suggestions are shown as chips; a suggestion that ends on a catalog leaf can be applied.

import { z } from 'zod';
import { callKaAction, decodeFlatAnswer } from './action';
import { leafIds } from '@/lib/ads/category-steps';
import type { CatalogEntry } from '@/types/catalog';

const ACTION = 'postListingWeb.suggestions.getCategorySuggestions';
export const MAX_KA_SUGGESTIONS = 3;

/** One suggestion as Kleinanzeigen answers it. */
export interface RawKaSuggestion {
  categoryId: number;
  breadcrumbName: string;
  /** e.g. `handy_telekom.art:apple`; null when the suggestion stops at the category. */
  attributesAsString: string | null;
}

/** A suggestion mapped onto the catalog: `id` is set only when it ends on a leaf. */
export interface KaSuggestion {
  id: string | null;
  /** Catalog level a non-leaf suggestion ends on (the picker opens there); null for leaves and unknown categories. */
  level: string | null;
  label: string;
}

export type KaSuggestionsStatus =
  | 'ok'
  | 'no-session'
  /** Kleinanzeigen was not asked at all (no workspace, no title, no catalog); shows no hint. */
  | 'not-asked'
  /** Kleinanzeigen refused the call (bot protection); the stored cookies may still be valid. */
  | 'blocked'
  | 'expired'
  | 'unreachable'
  | 'format-changed';

export type KaSuggestionsResult =
  | { status: 'ok'; suggestions: RawKaSuggestion[] }
  | { status: Exclude<KaSuggestionsStatus, 'ok'> };

/** What the UI needs: the status (for the "not logged in" hint) and the chips. */
export interface KaSuggestionChips {
  status: KaSuggestionsStatus;
  suggestions: KaSuggestion[];
}

const NOT_ASKED_CHIPS: KaSuggestionChips = { status: 'not-asked', suggestions: [] };

const answerSchema = z.object({
  categories: z.array(z.object({
    categoryId: z.number(),
    breadcrumbName: z.string(),
    attributesAsString: z.string().nullish(),
  })),
});

/** Suggestions from a raw answer; `null` when its shape is not the known one. `[null]` is "no suggestion". */
export function parseKaSuggestions(flat: unknown): RawKaSuggestion[] | null {
  if (Array.isArray(flat) && flat.length === 1 && flat[0] === null) return [];
  const parsed = answerSchema.safeParse(decodeFlatAnswer(flat));
  if (!parsed.success) return null;
  return parsed.data.categories.map((c) => ({ ...c, attributesAsString: c.attributesAsString ?? null }));
}

/** Ask Kleinanzeigen for category suggestions with the workspace's stored session. Never throws. */
export async function fetchKaSuggestions(workspace: string, title: string): Promise<KaSuggestionsResult> {
  const result = await callKaAction(workspace, ACTION, { title });
  if (result.status !== 'ok') return { status: result.status === 'busy' ? 'unreachable' : result.status };
  let suggestions: RawKaSuggestion[] | null;
  try {
    suggestions = parseKaSuggestions(result.answer);
  } catch {
    suggestions = null;
  }
  if (!suggestions) {
    console.warn('[ka] category suggestion answer has an unexpected shape');
    return { status: 'format-changed' };
  }
  return { status: 'ok', suggestions };
}

/** Catalog prefix ending on the numeric segment `categoryId` (prefers two segments, else the shortest). */
function baseFor(ids: string[], categoryId: number): string | null {
  const wanted = String(categoryId);
  const bases = new Set<string>();
  for (const id of ids) {
    const parts = id.split('/');
    for (let i = 0; i < parts.length; i++) {
      if (parts[i] === wanted) bases.add(parts.slice(0, i + 1).join('/'));
    }
  }
  const sorted = [...bases].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  return sorted.find((b) => b.split('/').length === 2) ?? sorted[0] ?? null;
}

/** `handy_telekom.art:apple` → `apple`; several pairs may be joined by `,` or `;`. */
function attributeValues(attributesAsString: string | null): string[] {
  if (!attributesAsString) return [];
  return attributesAsString
    .split(/[,;]/)
    .map((pair) => pair.slice(pair.indexOf(':') + 1).trim())
    .filter(Boolean);
}

/** Map suggestions onto catalog leaves (at most MAX_KA_SUGGESTIONS); non-leaf ones keep their label with `id: null`. */
export function mapKaSuggestions(categories: Record<string, CatalogEntry>, raw: RawKaSuggestion[]): KaSuggestion[] {
  const ids = Object.keys(categories);
  const leaves = new Set(leafIds(categories));
  return raw.slice(0, MAX_KA_SUGGESTIONS).map((s) => {
    let current: string | null = baseFor(ids, s.categoryId);
    if (current) {
      for (const value of attributeValues(s.attributesAsString)) {
        const child: string = `${current}/${value}`;
        if (!(child in categories)) break;
        current = child;
      }
    }
    const isLeaf = current !== null && leaves.has(current);
    return { id: isLeaf ? current : null, level: isLeaf ? null : current, label: s.breadcrumbName };
  });
}

/** Fetch and map in one step; the chips come back whatever the AI does and are never applied by the server. */
export async function loadKaSuggestionChips(
  workspace: string | undefined,
  title: string,
  categories: Record<string, CatalogEntry>,
): Promise<KaSuggestionChips> {
  if (!workspace) return NOT_ASKED_CHIPS;
  const result = await fetchKaSuggestions(workspace, title);
  if (result.status !== 'ok') return { status: result.status, suggestions: [] };
  return { status: 'ok', suggestions: mapKaSuggestions(categories, result.suggestions) };
}
