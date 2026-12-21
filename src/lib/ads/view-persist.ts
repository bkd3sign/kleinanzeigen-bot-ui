'use client';

import { readDevice, writeDevice } from '@/lib/device-setting';

// Device keys of the ads list view state; the URL stays the runtime source of truth, these mirror what the user last
// chose on this device so a fresh param-less /ads visit restores it. The sort is an account setting (`adList.sort`).
export const AD_FILTER_STORAGE_KEY = 'adListFilter';
export const AD_COLUMNS_STORAGE_KEY = 'adListColumns';
export const AD_COLUMNS_KNOWN_STORAGE_KEY = 'adListColumnsKnown';
export const AD_COLUMN_ORDER_STORAGE_KEY = 'adListColumnOrder';

/** True when the URL carries any param: every deep-link (incl. the transient priceDrop) wins over a restore. */
export function urlHasFilterParam(params: URLSearchParams): boolean {
  return [...params.keys()].length > 0;
}

/** Read the stored filter query string ('?status=all&interval=7'); null when absent or empty. */
export function readStoredFilterQuery(): string | null {
  const raw = readDevice(AD_FILTER_STORAGE_KEY);
  return raw?.trim() ? raw : null;
}

/**
 * Mirror the applied filter as a URL query string. `priceDrop` is a transient dashboard
 * deep-link and is never stored; an entirely empty filter stores '' (default view, not „no choice“).
 */
export function storeFilterQuery(params: URLSearchParams): void {
  const copy = new URLSearchParams(params.toString());
  copy.delete('priceDrop');
  copy.delete('price_drop');
  writeDevice(AD_FILTER_STORAGE_KEY, copy.toString());
}

/** Drop the stored filter („Filter zurücksetzen“ clears it too, so it does not resurrect). */
export function clearStoredFilter(): void {
  writeDevice(AD_FILTER_STORAGE_KEY, null);
}

/** Read the hidden ads table columns; null when absent (default: all visible). */
export function readHiddenColumns(): string | null {
  return readDevice(AD_COLUMNS_STORAGE_KEY);
}

/** Mirror the hidden ads table columns; an empty list stores '[]' (default view). */
export function storeHiddenColumns(keys: readonly string[]): void {
  writeDevice(AD_COLUMNS_STORAGE_KEY, JSON.stringify(keys));
}

/** The column keys the user's saved choice was made with; keys added later join as hidden. */
export function readKnownColumns(): string[] | null {
  const raw = readDevice(AD_COLUMNS_KNOWN_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : null;
  } catch {
    return null;
  }
}

/** Mirror the known column keys together with the choice, so future keys can be told apart. */
export function storeKnownColumns(keys: readonly string[]): void {
  writeDevice(AD_COLUMNS_KNOWN_STORAGE_KEY, JSON.stringify(keys));
}

/** Drop the stored column choice („Filter zurücksetzen“ clears it too, so it does not resurrect). */
export function clearStoredColumns(): void {
  writeDevice(AD_COLUMNS_STORAGE_KEY, null);
  writeDevice(AD_COLUMNS_KNOWN_STORAGE_KEY, null);
}

/** Read the stored column order; null when absent (default order). */
export function readStoredColumnOrder(): string | null {
  return readDevice(AD_COLUMN_ORDER_STORAGE_KEY);
}

/** Mirror the dragged column order. */
export function storeColumnOrder(keys: readonly string[]): void {
  writeDevice(AD_COLUMN_ORDER_STORAGE_KEY, JSON.stringify(keys));
}

/** Drop the stored column order („Filter zurücksetzen“ clears it too). */
export function clearStoredColumnOrder(): void {
  writeDevice(AD_COLUMN_ORDER_STORAGE_KEY, null);
}
