// Column visibility of the ads table (desktop view). Pure logic — UI lives in AdTable.tsx.
import type { ReactNode } from 'react';

export type AdColumnKey =
  | 'price'
  | 'apr'
  | 'apr_room'
  | 'reposts'
  | 'reductions'
  | 'republication_interval'
  | 'next_repub'
  | 'category'
  | 'status'
  | 'shipping_type'
  | 'views'
  | 'views_trend'
  | 'watchlist'
  | 'ka_order'
  | 'created_on'
  | 'updated_on'
  | 'expires_at'
  | 'days_online'
  | 'views_per_day'
  | 'replies'
  | 'watch_rate'
  | 'reply_rate'
  | 'ka_suggestion'
  | 'gap';

/** Column order mirrors the table header. German labels as shown in the toggle menu. */
export const AD_COLUMNS: Array<{ key: AdColumnKey; label: string }> = [
  { key: 'price', label: 'Preis' },
  { key: 'apr', label: 'APR' },
  { key: 'republication_interval', label: 'Intervall' },
  { key: 'category', label: 'Kategorie' },
  { key: 'status', label: 'Status' },
  { key: 'shipping_type', label: 'Versand' },
  { key: 'views', label: 'Aufrufe' },
  { key: 'watchlist', label: 'Merkliste' },
  { key: 'created_on', label: 'Erstellt' },
  { key: 'updated_on', label: 'Aktualisiert' },
  { key: 'expires_at', label: 'Endet' },
  { key: 'apr_room', label: 'Senkbar' },
  { key: 'reposts', label: 'Reposts' },
  { key: 'reductions', label: 'Senkungen' },
  { key: 'next_repub', label: 'Fällig' },
  { key: 'views_trend', label: 'Aufrufe-Trend' },
  { key: 'ka_order', label: 'Geändert' },
  { key: 'days_online', label: 'Tage online' },
  { key: 'views_per_day', label: 'Aufrufe/Tag' },
  { key: 'replies', label: 'Nachrichten' },
  { key: 'watch_rate', label: 'Merkrate' },
  { key: 'reply_rate', label: 'Anfragequote' },
  { key: 'ka_suggestion', label: 'KA-Vorschlag' },
  { key: 'gap', label: 'Abstand' },
];

/** Thematic groups of the columns dropdown, in display order (Preis & APR / Zeit / Versand / Aufrufe). */
export const AD_COLUMN_GROUPS: Array<{ label: string; keys: AdColumnKey[] }> = [
  { label: 'Preis', keys: ['price', 'apr', 'apr_room', 'reposts', 'reductions', 'ka_suggestion', 'gap'] },
  { label: 'Zeit', keys: ['republication_interval', 'next_repub', 'created_on', 'updated_on', 'expires_at', 'ka_order'] },
  { label: 'Versand', keys: ['shipping_type', 'category'] },
  { label: 'Aufrufe', keys: ['views', 'views_trend', 'watchlist', 'status', 'days_online', 'views_per_day', 'replies', 'watch_rate', 'reply_rate'] },
];

const VALID_KEYS = new Set(AD_COLUMNS.map((c) => c.key));

/** Hidden by default: the specialist columns; one click in the „…“ menu shows them.
 * Anzeige (title) and Aktion (actions) are always on and never listed. */
export const DEFAULT_HIDDEN_COLUMNS: AdColumnKey[] = [
  'apr_room', 'reposts', 'reductions', 'next_repub', 'views_trend', 'ka_order',
  'days_online', 'views_per_day', 'replies', 'watch_rate', 'reply_rate', 'ka_suggestion', 'gap',
];

export function isValidColumnKey(key: string): key is AdColumnKey {
  return VALID_KEYS.has(key as AdColumnKey);
}

/** Column keys this app version knows; a saved choice made with fewer keys hides the rest. */
export const KNOWN_COLUMN_KEYS: AdColumnKey[] = AD_COLUMNS.map((c) => c.key);
/** Keys a stored choice may predate; they join as hidden until the user shows them. */
export const NEW_COLUMN_KEYS: AdColumnKey[] = ['days_online', 'views_per_day', 'replies', 'watch_rate', 'reply_rate', 'ka_suggestion', 'gap'];

/**
 * Parse a stored hidden-column list; unknown keys are dropped (renamed/removed columns).
 * No store at all → the default view (DEFAULT_HIDDEN_COLUMNS). A stored '[]' is an
 * explicit "all visible" choice and stays empty for the keys the choice was made with;
 * keys it cannot know about (added later) join as hidden, so a stored choice never
 * grows the table by surprise.
 */
export function parseHiddenColumns(raw: string | null, knownKeys: readonly string[] | null = null): AdColumnKey[] {
  if (!raw) return [...DEFAULT_HIDDEN_COLUMNS];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...DEFAULT_HIDDEN_COLUMNS];
    const hidden = parsed.filter((k): k is AdColumnKey => typeof k === 'string' && isValidColumnKey(k));
    // A choice saved before a key existed cannot have shown it: the newcomer starts hidden
    const known = new Set(knownKeys ?? KNOWN_COLUMN_KEYS.filter((k) => !NEW_COLUMN_KEYS.includes(k)));
    const newcomers = DEFAULT_HIDDEN_COLUMNS.filter((k) => !known.has(k));
    return [...hidden.filter((k) => known.has(k) || !NEW_COLUMN_KEYS.includes(k)), ...newcomers.filter((k) => !hidden.includes(k))];
  } catch {
    return [...DEFAULT_HIDDEN_COLUMNS];
  }
}

/**
 * A column may only be hidden when at least one other data column stays visible —
 * an ads table with just the title would look broken.
 */
export function canHideColumn(key: AdColumnKey, hidden: readonly AdColumnKey[]): boolean {
  const remaining = AD_COLUMNS.filter((c) => c.key !== key && !hidden.includes(c.key));
  return remaining.length > 0;
}

/**
 * Parse a stored column order; returns null when absent or malformed. Unknown keys are
 * dropped, missing keys are appended in default order — the table never loses a column.
 */
export function parseColumnOrder(raw: string | null): AdColumnKey[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const known = parsed.filter((k): k is AdColumnKey => typeof k === 'string' && isValidColumnKey(k));
    return [...known, ...AD_COLUMNS.map((c) => c.key).filter((k) => !known.includes(k))];
  } catch {
    return null;
  }
}

export function columnLabel(key: AdColumnKey): ReactNode {
  return AD_COLUMNS.find((c) => c.key === key)?.label ?? key;
}
