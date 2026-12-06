// The one validator for attribute values an AI (or any untrusted source) proposes. A value is kept only if Kleinanzeigen offers it for
// that field (an option, or the chosen parent value's list; true/false for a checkbox; a plain number for a number field), else dropped.
// Used via resolveCategoryAndAttributes by the generator, the quick-edit autosuggest and the attribute fill. Pure and client-safe.

import type { CatalogOption } from '@/types/catalog';
import { hardError } from './attribute-checks';
import {
  INPUT_COMBOBOX_KEYS,
  sanitizeNumberInput,
  shortKey,
  visibleAttributes,
  type ResolvedAttribute,
} from './category-attributes';

/** Value as stored in the YAML: brand fields hold the display text (the bot types it into a search box), all others the option value. */
export function storedOptionValue(key: string, option: CatalogOption): string {
  return INPUT_COMBOBOX_KEYS.has(shortKey(key)) ? option.text : option.value;
}

/** The field's own „Sonstige / Weitere / Andere“ option, used when nothing better is known. */
export function fallbackOption(options: CatalogOption[] | undefined): CatalogOption | undefined {
  return options?.find((o) => {
    const text = o.text.toLowerCase();
    return /^(sonstige|other|andere)/.test(o.value) || /^(sonstige|weitere|andere)/.test(text);
  });
}

// Spelling-only company suffixes: „Adidas Originals“ is adidas, but „Street Level“ is not „Street“.
const BRAND_SUFFIXES = /(?:\s+(?:industries|originals|strauss|& co\.?|co\.?|gmbh|ag|inc\.?|ltd\.?|sportswear|jeans|collection))+$/;

function brandKey(name: string): string {
  const lower = name.trim().toLowerCase().replace(/’/g, "'").replace(BRAND_SUFFIXES, '');
  return lower.replace(/[^a-z0-9äöüß]+/g, '');
}

/**
 * Free-text brand → the stored value of the catalog option with the same full name (after dropping
 * company suffixes and punctuation); an unknown brand → the field's „Sonstige“ option; none → null.
 * Never a partial match: „Street Level“ must not become the option „Street“.
 */
export function matchBrand(text: string, options: CatalogOption[], key = 'brand_s'): string | null {
  const wanted = brandKey(text);
  if (!wanted) return null;
  const hit = options.find((o) => wanted === brandKey(o.value) || wanted === brandKey(o.text));
  const option = hit ?? fallbackOption(options);
  return option ? storedOptionValue(key, option) : null;
}

/** Fixed by the category itself: a field with exactly one option (161/173/apple → art_s=apple, a BMW 3er → marke and model). */
export function pinnedAttributes(attrs: ResolvedAttribute[]): Record<string, string> {
  const pinned: Record<string, string> = {};
  for (const a of attrs) {
    if (a.type === 'select' && !a.dependsOn && !a.optionsBy && a.options?.length === 1) {
      pinned[shortKey(a.key)] = storedOptionValue(a.key, a.options[0]);
    }
  }
  return pinned;
}

function matchOption(key: string, options: CatalogOption[] | undefined, raw: unknown): string | null {
  if (!options?.length || (typeof raw !== 'string' && typeof raw !== 'number')) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  const hit = options.find((o) => o.value === text)
    ?? options.find((o) => o.value.toLowerCase() === lower)
    ?? options.find((o) => o.text.toLowerCase() === lower);
  return hit ? storedOptionValue(key, hit) : null;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A plain, non-negative number in the field's format: no text, no estimate, no unit. German
// thousands dots are read ("1.500" → 1500); a decimal answer for an integer field is dropped. The
// value itself is converted by the form's parser (sanitizeNumberInput), so there is one reading of German numbers.
function numberAnswer(raw: unknown, attr: ResolvedAttribute): string | null {
  const kind = attr.numberKind ?? 'decimal';
  const unit = attr.unit;
  let text: string;
  if (typeof raw === 'number') {
    // A JSON number has no thousands dots: hand it over in German notation. No exponent form (1e+21, 1e-7).
    if (!Number.isFinite(raw) || raw < 0 || /e/i.test(String(raw))) return null;
    if (kind === 'int' && !Number.isInteger(raw)) return null;
    text = String(raw).replace('.', ',');
  } else if (typeof raw === 'string') {
    text = raw.trim();
    if (unit) text = text.replace(new RegExp(`\\s*${escapeRegExp(unit)}$`, 'i'), '');
    // int: digits, German thousands dots, at most a zero fraction; decimal: one comma at most.
    const shape = kind === 'int'
      ? /^(?:0|[1-9]\d{0,2}(?:\.\d{3})+|[1-9]\d*)(?:,0*)?$/
      : /^(?:\d+|\d{1,3}(?:\.\d{3})+|\d+\.\d+)(?:,\d+)?$/;
    if (!shape.test(text)) return null;
  } else {
    return null;
  }
  // The form's own check has the last word: what it refuses is never stored (e.g. „1.5,3“).
  if (hardError(attr, text) !== null) return null;
  const parsed = sanitizeNumberInput(text, kind);
  return /^\d+(?:\.\d+)?$/.test(parsed) ? parsed : null;
}

function yearAnswer(raw: unknown): string | null {
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  return /^\d{4}$/.test(text) ? text : null;
}

/** One answer for one field part, as the catalog offers it; null when it is not an offered value. */
export function normalizeAnswer(attr: ResolvedAttribute, part: 'main' | 'year', raw: unknown): string | null {
  switch (attr.type) {
    case 'boolean': {
      const text = String(raw).toLowerCase();
      return text === 'true' || text === 'false' ? text : null;
    }
    case 'number':
      return numberAnswer(raw, attr);
    case 'month-year':
      if (part === 'main') return matchOption(attr.key, attr.options, raw);
      return attr.yearOptions?.length ? matchOption(attr.yearKey ?? attr.key, attr.yearOptions, raw) : yearAnswer(raw);
    default:
      return matchOption(attr.key, attr.options, raw);
  }
}

interface FieldPart {
  attr: ResolvedAttribute;
  part: 'main' | 'year';
}

/** Short key → field and part, for every stored key (both keys of a month-year pair). */
export function fieldParts(attrs: ResolvedAttribute[]): Map<string, FieldPart> {
  const parts = new Map<string, FieldPart>();
  for (const attr of attrs) {
    parts.set(shortKey(attr.key), { attr, part: 'main' });
    if (attr.yearKey) parts.set(shortKey(attr.yearKey), { attr, part: 'year' });
  }
  return parts;
}

/**
 * Keep the answers the catalog offers, drop the rest (unknown keys, values of another field or parent value, text where a number
 * belongs). Parents are checked before children; `base` holds values already set (neither checked nor returned); with `only`,
 * other keys are dropped. Returns the accepted answers under their short keys.
 */
export function normalizeAttributes(
  answers: Record<string, unknown>,
  attrs: ResolvedAttribute[],
  base: Record<string, string> = {},
  only?: ReadonlySet<string>,
): Record<string, string> {
  const parts = fieldParts(attrs);
  const pending = new Map<string, unknown>();
  for (const [key, raw] of Object.entries(answers)) {
    const sk = shortKey(key);
    if (raw == null || raw === '' || !parts.has(sk) || (only && !only.has(sk))) continue;
    pending.set(sk, raw);
  }
  const accepted: Record<string, string> = {};
  for (let pass = 0; pass <= attrs.length && pending.size > 0; pass++) {
    const visible = new Map(visibleAttributes(attrs, { ...base, ...accepted }).map((a) => [a.key, a]));
    let settled = false;
    for (const [sk, raw] of [...pending]) {
      const { attr, part } = parts.get(sk)!;
      const shown = visible.get(attr.key);
      if (!shown) continue; // its parent is not chosen (yet)
      pending.delete(sk);
      settled = true;
      const value = normalizeAnswer(shown, part, raw);
      if (value !== null) accepted[sk] = value;
    }
    if (!settled) break;
  }
  return accepted;
}
