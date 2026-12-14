'use client';

import type { AdSortKey } from '@/components/ads/AdTable';
import type { SortDir } from '@/hooks/useSort';
import type { AdListFilter } from '@/lib/ads/list-filter';

// localStorage keys of the ads list view state; the URL stays the runtime source of truth,
// these mirror what the user last chose so a fresh param-less /ads visit restores it.
export const AD_FILTER_STORAGE_KEY = 'adListFilter';
export const AD_SORT_STORAGE_KEY = 'adListSort';
export const AD_COLUMNS_STORAGE_KEY = 'adListColumns';
export const AD_COLUMNS_KNOWN_STORAGE_KEY = 'adListColumnsKnown';
export const AD_COLUMN_ORDER_STORAGE_KEY = 'adListColumnOrder';

interface StoredSort { key: AdSortKey; dir: SortDir }

/** True when the URL carries any param: every deep-link (incl. the transient priceDrop) wins over a restore. */
export function urlHasFilterParam(params: URLSearchParams): boolean {
  return [...params.keys()].length > 0;
}

/** Read the stored filter query string ('?status=all&interval=7'); null when absent or empty. */
export function readStoredFilterQuery(): string | null {
  try {
    const raw = localStorage.getItem(AD_FILTER_STORAGE_KEY);
    if (!raw) return null;
    return raw.trim() ? raw : null;
  } catch {
    return null;
  }
}

/**
 * Mirror the applied filter as a URL query string. `priceDrop` is a transient dashboard
 * deep-link and is never stored; an entirely empty filter stores '' (default view, not „no choice“).
 */
export function storeFilterQuery(params: URLSearchParams): void {
  try {
    const copy = new URLSearchParams(params.toString());
    copy.delete('priceDrop');
    copy.delete('price_drop');
    localStorage.setItem(AD_FILTER_STORAGE_KEY, copy.toString());
  } catch {
    /* storage unavailable — persistence is best-effort */
  }
}

/** Read the stored sort; null when absent or malformed. */
export function readStoredSort(): StoredSort | null {
  try {
    const raw = localStorage.getItem(AD_SORT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSort>;
    if (typeof parsed.key !== 'string' || (parsed.dir !== 'asc' && parsed.dir !== 'desc')) return null;
    return { key: parsed.key as AdSortKey, dir: parsed.dir };
  } catch {
    return null;
  }
}

/** Mirror the chosen sort; best-effort like the filter. */
export function storeSort(key: AdSortKey, dir: SortDir): void {
  try {
    localStorage.setItem(AD_SORT_STORAGE_KEY, JSON.stringify({ key, dir }));
  } catch {
    /* storage unavailable */
  }
}

/** Drop the stored filter („Filter zurücksetzen“ clears it too, so it does not resurrect). */
export function clearStoredFilter(): void {
  try {
    localStorage.removeItem(AD_FILTER_STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Drop the stored sort („Zurücksetzen“ also returns to the default title/asc order). */
export function clearStoredSort(): void {
  try {
    localStorage.removeItem(AD_SORT_STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Read the hidden ads table columns; null when absent (default: all visible). */
export function readHiddenColumns(): string | null {
  try {
    return localStorage.getItem(AD_COLUMNS_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Mirror the hidden ads table columns; an empty list stores '[]' (default view). */
export function storeHiddenColumns(keys: readonly string[]): void {
  try {
    localStorage.setItem(AD_COLUMNS_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    /* storage unavailable — persistence is best-effort */
  }
}

/** The column keys the user's saved choice was made with; keys added later join as hidden. */
export function readKnownColumns(): string[] | null {
  try {
    const raw = localStorage.getItem(AD_COLUMNS_KNOWN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : null;
  } catch {
    return null;
  }
}

/** Mirror the known column keys together with the choice, so future keys can be told apart. */
export function storeKnownColumns(keys: readonly string[]): void {
  try {
    localStorage.setItem(AD_COLUMNS_KNOWN_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    /* storage unavailable — persistence is best-effort */
  }
}

/** Drop the stored column choice („Filter zurücksetzen“ clears it too, so it does not resurrect). */
export function clearStoredColumns(): void {
  try {
    localStorage.removeItem(AD_COLUMNS_STORAGE_KEY);
    localStorage.removeItem(AD_COLUMNS_KNOWN_STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Read the stored column order; null when absent (default order). */
export function readStoredColumnOrder(): string | null {
  try {
    return localStorage.getItem(AD_COLUMN_ORDER_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Mirror the dragged column order. */
export function storeColumnOrder(keys: readonly string[]): void {
  try {
    localStorage.setItem(AD_COLUMN_ORDER_STORAGE_KEY, JSON.stringify(keys));
  } catch {
    /* storage unavailable — persistence is best-effort */
  }
}

/** Drop the stored column order („Filter zurücksetzen“ clears it too). */
export function clearStoredColumnOrder(): void {
  try {
    localStorage.removeItem(AD_COLUMN_ORDER_STORAGE_KEY);
  } catch {
    /* storage unavailable */
  }
}
