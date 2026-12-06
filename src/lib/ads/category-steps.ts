// Level-by-level category choice: the AI never sees the whole catalog, only the options of one
// level (numbered), and answers with a number. Pure helpers; the walk itself is in category-walk.ts.

import type { CatalogEntry } from '@/types/catalog';

type Categories = Record<string, CatalogEntry>;

/**
 * Number of ID parts the first list is grouped by. Measured 2026-11-25: with 2 the first list had
 * 147 options and the model picked catch-all leaves (0 of 15 right); with 1 it is the 15 areas.
 */
export const FIRST_STEP_SEGMENTS = 1;

/** A walk never takes more steps than this. */
export const MAX_WALK_STEPS = 6;

/** Number of ID parts that identify the options of the level `within` ('' = the first level). */
export function levelSegments(within: string): number {
  return within ? within.split('/').length + 1 : FIRST_STEP_SEGMENTS;
}

export interface CategoryChoice {
  /** First `segments` ID parts of the leaves this option stands for. */
  prefix: string;
  label: string;
  /** The category itself when this option is a leaf, else null (one more level follows). */
  leaf: string | null;
}

/** Categories without a child; only these can be chosen. Works for catalogs without parent entries. */
export function leafIds(categories: Categories): string[] {
  const parents = new Set<string>();
  for (const id of Object.keys(categories)) {
    const cut = id.lastIndexOf('/');
    if (cut > 0 && id.slice(0, cut) in categories) parents.add(id.slice(0, cut));
  }
  return Object.keys(categories).filter((id) => !parents.has(id));
}

/** Options of one step: the leaves inside `within`, grouped by their first `segments` ID parts. */
export function nextChoices(
  categories: Categories,
  leaves: string[],
  within: string,
  segments: number,
): CategoryChoice[] {
  const out = new Map<string, CategoryChoice>();
  for (const leaf of leaves) {
    if (within && !leaf.startsWith(`${within}/`)) continue;
    const parts = leaf.split('/');
    const prefix = parts.slice(0, segments).join('/');
    if (out.has(prefix)) continue;
    const fullName = categories[leaf].category_name;
    const names = fullName.split(' > ');
    const enough = names.length >= segments;
    const label = within
      ? (enough ? names[segments - 1] : fullName)
      : (enough ? names.slice(0, segments).join(' > ') : fullName);
    out.set(prefix, { prefix, label, leaf: parts.length <= segments ? leaf : null });
  }
  return [...out.values()];
}

/** The option number in a model answer ("3", "Nr. 3"); null when absent, out of range or ambiguous. */
export function parseChoiceNumber(answer: string, count: number): number | null {
  const match = /^\D*?(\d+)\D*$/.exec(answer.trim());
  if (!match) return null;
  const n = Number(match[1]);
  return n >= 1 && n <= count ? n : null;
}
