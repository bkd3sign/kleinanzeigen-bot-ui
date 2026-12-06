// Checks of attribute values in three levels, pure and catalog-based: 1. hardError (cannot be saved: not a number, not whole, negative,
// required but empty), 2. softHint (plausible but unusual: shown as a hint, saving goes on), 3. rejectedField (find the field Kleinanzeigen
// named). Plus requiredMissing, the one definition of "a required field has no value" (form, API, status).

import type { Catalog } from '@/types/catalog';
import { pinnedAttributes } from './attribute-answers';
import {
  DERIVED_ATTRIBUTES,
  attrBase,
  derivedRequirementMet,
  derivedRequiredAttributes,
  numberText,
  pruneOrphanAttrs,
  resolveAttributes,
  sanitizeNumberInput,
  shortKey,
  visibleAttributes,
  type ResolvedAttribute,
} from './category-attributes';

export const REQUIRED_MESSAGE = 'Pflichtfeld – bitte ausfüllen';

/** Above these values a number with that unit is unusual enough to ask the user to check it. */
export const UNIT_HINT_MAX: Record<string, number> = { 'm²': 1000, '€': 100000, km: 1000000, PS: 2000, Zimmer: 30 };

// The number part (numberText: digits, dots, commas) in German notation; the dot only groups thousands
// unless it is the single decimal point of an unformatted number. Mirrors what sanitizeNumberInput reads.
const INT_SHAPE = /^(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,0*)?$/;
const DECIMAL_SHAPE = /^(?:(?:\d{1,3}(?:\.\d{3})+|\d*),\d+|\d{1,3}(?:\.\d{3})+|\d*\.\d+|\d+)$/;

/** Why `raw` cannot be saved in this field; null when it can (or when an optional field is empty). */
export function hardError(attr: ResolvedAttribute, raw: string): string | null {
  const text = raw.trim();
  if (text === '') return attr.required && attr.type !== 'boolean' ? REQUIRED_MESSAGE : null;
  if (attr.type !== 'number') return null;
  if (/^[-−–]/.test(text)) return 'Der Wert darf nicht negativ sein';
  // A trailing separator ("650,-" → "650,", "65,") is read like sanitizeNumberInput reads it.
  const core = numberText(text).replace(/[.,]$/, '');
  if (!core) return 'Bitte eine Zahl eingeben';
  if (attr.numberKind === 'int') {
    if (INT_SHAPE.test(core)) return null;
    return DECIMAL_SHAPE.test(core) ? 'Bitte eine ganze Zahl eingeben' : 'Das ist keine gültige Zahl';
  }
  return DECIMAL_SHAPE.test(core) ? null : 'Das ist keine gültige Zahl';
}

/** What the form stores for typed number text: the normalized number, or the text itself while it is invalid (so saving is blocked). */
export function storedNumberValue(attr: ResolvedAttribute, text: string): string {
  const invalid = text.trim() !== '' && hardError(attr, text) !== null;
  return invalid ? text : sanitizeNumberInput(text, attr.numberKind ?? 'decimal');
}

/** Hint for an unusually high number; null for anything else (and whenever hardError applies). */
export function softHint(attr: ResolvedAttribute, raw: string): string | null {
  if (attr.type !== 'number' || !attr.unit || raw.trim() === '' || hardError(attr, raw) !== null) return null;
  const max = UNIT_HINT_MAX[attr.unit];
  const value = Number(sanitizeNumberInput(raw, attr.numberKind ?? 'decimal'));
  if (max === undefined || !(value > max)) return null;
  return `Ungewöhnlich hoch für ${attr.unit} (über ${max.toLocaleString('de-DE')}) – bitte prüfen`;
}

const REJECTION_PREFIX = /^.*?Validierung des Anzeigenformulars fehlgeschlagen:\s*/;

export interface RejectedField {
  /** Key of the attribute (the year key for the year part of a month-year field). */
  key: string;
  /** The form's message for that field, as the bot reports it. */
  message: string;
}

const REJECTION_KEY = /\s*\[([^\]]+)\]\s*$/;

/** Splits the " [category.field]" the bot appends to a label (no type suffix) off the label; key is null when absent. */
export function splitReportedKey(label: string): { label: string; key: string | null } {
  const m = REJECTION_KEY.exec(label);
  return m ? { label: label.slice(0, m.index), key: m[1].trim() } : { label, key: null };
}

/** The rejection text with every reported field key removed from its labels, for display. */
export function stripReportedKeys(message: string): string {
  return message
    .split(/(;\s+)/)
    .map((part, i) => {
      const colon = part.indexOf(':');
      if (i % 2 === 1 || colon === -1) return part;
      return splitReportedKey(part.slice(0, colon)).label + part.slice(colon);
    })
    .join('');
}

/**
 * The fields a rejection names: "<prefix>: <label> [<key>]: <message>", several fields joined by "; " (the prefix
 * and the key may be left out). One entry per segment that matches an attribute of the category, by key first
 * (category prefix and type suffix ignored), then by label; other segments are ignored.
 */
export function rejectedFields(message: string, attrs: ResolvedAttribute[]): RejectedField[] {
  const found: RejectedField[] = [];
  for (const segment of message.replace(REJECTION_PREFIX, '').split(/;\s+/)) {
    const colon = segment.indexOf(':');
    if (colon === -1) continue;
    const { label: rawLabel, key } = splitReportedKey(segment.slice(0, colon));
    const reportedKey = key ? attrBase(key) : null;
    const label = rawLabel.replace(/[\s*]+$/, '').trim().toLowerCase();
    const text = segment.slice(colon + 1).trim();
    if (!label && !reportedKey) continue;
    const byKey = reportedKey ? keyMatch(attrs, reportedKey) : undefined;
    if (byKey) { found.push({ key: byKey, message: text }); continue; }
    if (!label) continue;
    for (const a of attrs) {
      const parts: [string, string][] = a.type === 'month-year' && a.partLabels && a.yearKey
        ? [[a.partLabels.month, a.key], [a.partLabels.year, a.yearKey], [a.label, a.key]]
        : [[a.label, a.key]];
      const hit = parts.find(([l]) => l.toLowerCase() === label);
      if (hit) { found.push({ key: hit[1], message: text }); break; }
    }
  }
  return found;
}

/** The attribute key (the year key for a month-year year part) whose base name equals `base`. */
function keyMatch(attrs: ResolvedAttribute[], base: string): string | undefined {
  for (const a of attrs) {
    if (attrBase(a.key) === base) return a.key;
    if (a.yearKey && attrBase(a.yearKey) === base) return a.yearKey;
  }
  return undefined;
}

/** The ad fields the checks read. */
export interface CheckedAd {
  category?: unknown;
  special_attributes?: Record<string, unknown> | null;
  shipping_type?: unknown;
  shipping_options?: readonly string[] | null;
}

const isEmptyValue = (v: unknown): boolean => v === undefined || v === null || String(v).trim() === '';

function catalogAttributes(category: unknown, catalog: Catalog) {
  const id = typeof category === 'string' ? category : '';
  const entry = id ? catalog.categories[id] : undefined;
  return entry ? { entry, attrs: resolveAttributes(entry, catalog.shared_attributes, id) } : null;
}

/** Stored values by short key (the form and the YAML use short keys; older data may carry a category prefix). */
export function valuesByShortKey(raw: Record<string, unknown> | null | undefined): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw ?? {})) if (!isEmptyValue(v)) values[shortKey(k)] = String(v);
  return values;
}

/**
 * Visible required fields of the ad's category without a value. A value pinned by the category counts as
 * filled; a hidden dependent field never blocks; booleans always have an answer. Derived fields (versand_s)
 * are met by the ad's shipping type and come last, so callers tell them apart by `shortKey(key)`.
 */
export function requiredMissing(ad: CheckedAd, catalog: Catalog): ResolvedAttribute[] {
  const found = catalogAttributes(ad.category, catalog);
  if (!found) return [];
  const values = { ...pinnedAttributes(found.attrs), ...valuesByShortKey(ad.special_attributes) };
  const missing = visibleAttributes(found.attrs, values).filter((a) => {
    if (!a.required || a.type === 'boolean') return false;
    if (isEmptyValue(values[shortKey(a.key)])) return true;
    return a.type === 'month-year' && !!a.yearKey && isEmptyValue(values[shortKey(a.yearKey)]);
  });
  const derived = derivedRequiredAttributes(found.entry, catalog.shared_attributes)
    .filter((a) => !derivedRequirementMet(a.key, { shipping_type: typeof ad.shipping_type === 'string' ? ad.shipping_type : null }));
  return [...missing, ...derived];
}

export interface AttributeProblem {
  attr: ResolvedAttribute;
  message: string;
}

/** Stored number values that hardError refuses (typed text kept by storedNumberValue, or damaged older data). */
export function invalidNumbers(ad: CheckedAd, catalog: Catalog): AttributeProblem[] {
  const found = catalogAttributes(ad.category, catalog);
  if (!found) return [];
  const values = valuesByShortKey(ad.special_attributes);
  const problems: AttributeProblem[] = [];
  for (const attr of visibleAttributes(found.attrs, values)) {
    const value = values[shortKey(attr.key)];
    const message = attr.type === 'number' && value !== undefined ? hardError(attr, value) : null;
    if (message) problems.push({ attr, message });
  }
  return problems;
}

export interface AttributeFormErrors {
  /** Message for the attributes block (names the fields). */
  special_attributes?: string;
  /** Message for the shipping type: a required field the bot fills from it. */
  shipping_type?: string;
}

/**
 * What keeps the form from saving: required fields without a value (only with `requireFields`) and numbers that are no numbers.
 * Empty when the category defines none or all is fine.
 */
export function attributeFormErrors(ad: CheckedAd, catalog: Catalog, requireFields = true): AttributeFormErrors {
  const errors: AttributeFormErrors = {};
  const missing = requireFields ? requiredMissing(ad, catalog) : [];
  const labels = missing.filter((a) => !(shortKey(a.key) in DERIVED_ATTRIBUTES)).map((a) => a.label);
  const invalid = invalidNumbers(ad, catalog).map((p) => `${p.attr.label} (${p.message})`);
  if (labels.length > 0) errors.special_attributes = `${REQUIRED_MESSAGE}: ${labels.join(', ')}`;
  else if (invalid.length > 0) errors.special_attributes = `Ungültiger Wert: ${invalid.join(', ')}`;
  if (missing.some((a) => shortKey(a.key) in DERIVED_ATTRIBUTES)) errors.shipping_type = 'Pflichtfeld – bitte Versandart wählen';
  return errors;
}

/** Category and attributes of an ad, as far as "did the user change them" needs. */
export interface StoredAttributes {
  category?: unknown;
  special_attributes?: Record<string, unknown> | null;
}

/**
 * The ad's attributes without the keys its category no longer defines (derived fields stay; a known category
 * without defined attributes has none, so every key goes). Exactly the keys `catalogIssues` flags as gone, so
 * nothing is removed without a notice. Same object when nothing is dropped.
 */
export function withoutGoneAttributes(ad: CheckedAd, catalog: Catalog): Record<string, unknown> | null | undefined {
  const found = catalogAttributes(ad.category, catalog);
  if (!found || !ad.special_attributes) return ad.special_attributes;
  const raw = ad.special_attributes as Record<string, string>;
  return pruneOrphanAttrs(raw, found.attrs);
}

/** `withoutGoneAttributes` plus how many keys it removed: the count for „N Merkmale passen nicht zur neuen Kategorie“. */
export function dropGoneAttributes(ad: CheckedAd, catalog: Catalog): { attributes: Record<string, unknown> | null | undefined; dropped: number } {
  const attributes = withoutGoneAttributes(ad, catalog);
  const count = (a: Record<string, unknown> | null | undefined) => Object.keys(a ?? {}).length;
  return { attributes, dropped: count(ad.special_attributes) - count(attributes) };
}

/** Hint after a category change removed attributes the new category lacks (empty without a removal). */
export function droppedAttributesNote(dropped: number): string {
  if (dropped <= 0) return '';
  return dropped === 1
    ? '1 Merkmal passt nicht zur neuen Kategorie und wurde entfernt.'
    : `${dropped} Merkmale passen nicht zur neuen Kategorie und wurden entfernt.`;
}

/**
 * The ad's attributes plus the values its category fixes (a field with exactly one option) where none is stored:
 * the form shows them as set, so a save writes them. A stored value is never replaced. Same object when nothing is added.
 */
export function withPinnedAttributes(ad: CheckedAd, catalog: Catalog): Record<string, unknown> | null | undefined {
  const found = catalogAttributes(ad.category, catalog);
  if (!found) return ad.special_attributes;
  const stored = valuesByShortKey(ad.special_attributes);
  const missing = Object.entries(pinnedAttributes(found.attrs)).filter(([key]) => !(key in stored));
  return missing.length === 0 ? ad.special_attributes : { ...ad.special_attributes, ...Object.fromEntries(missing) };
}

/**
 * Whether `next` changes the category or the attributes compared with the stored ad (key order/prefixes, empty values and number-vs-string
 * do not count; with the catalog, attributes the category no longer defines do not count either). Decides when required fields are enforced.
 */
export function attributesChanged(stored: StoredAttributes, next: StoredAttributes, catalog?: Catalog | null): boolean {
  const normalized = (a: StoredAttributes) => JSON.stringify([
    typeof a.category === 'string' ? a.category.trim() : '',
    Object.entries(valuesByShortKey(catalog ? withoutGoneAttributes(a, catalog) : a.special_attributes)).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)),
  ]);
  return normalized(stored) !== normalized(next);
}
