import type { CatalogDefinition, CatalogEntry, CatalogOption } from '@/types/catalog';
import type { SelectOption } from '@/types/ui';

/**
 * Pure logic for resolving category-specific attributes.
 * Extracted from CategoryAttributesPicker for testability.
 */

// Short keys of attributes using a text-search input combobox — bot matches by display text.
// All other attributes use button/select handlers and must keep their API value.
export const INPUT_COMBOBOX_KEYS = new Set(['brand_s', 'marke_s']);

type DependsOn = NonNullable<CatalogDefinition['depends_on']>[number];
type OptionsBy = NonNullable<CatalogDefinition['options_by']>;

export interface ResolvedAttribute {
  key: string;
  label: string;
  options?: CatalogOption[];
  type: 'select' | 'boolean' | 'number' | 'range' | 'month-year';
  yearKey?: string;
  partLabels?: { month: string; year: string };
  yearOptions?: CatalogOption[];
  required: boolean;
  unit?: string;
  group?: string;
  numberKind?: 'int' | 'decimal';
  /** Field is shown only while one of these parent values is chosen (any match counts). */
  dependsOn?: DependsOn[];
  /** Options per parent key and parent value; replaces `options` while that parent value is chosen. */
  optionsBy?: OptionsBy;
}

// Catalog fields the bot fills from a regular ad field, never from special_attributes
// (publishing_form.py: "Versand" comes from shipping_type). They stay out of the form, chips and
// AI prompt; an older value in the YAML is left untouched.
export const DERIVED_ATTRIBUTES: Record<string, 'shipping_type'> = { versand_s: 'shipping_type' };

// Translations for attribute base names
const LABEL_DE: Record<string, string> = {
  art: 'Art', type: 'Typ', condition: 'Zustand', color: 'Farbe', brand: 'Marke',
  model: 'Modell', fuel: 'Kraftstoff', shift: 'Getriebe', location: 'Lage',
  swap: 'Tausch', online_tour: 'Online-Besichtigung', working_hours: 'Arbeitszeit',
  device_equipment: 'Ausstattung', wage: 'Gehalt',
  anzahl_tueren: 'Türanzahl', material_innenausstattung: 'Innenausstattung',
  schaden: 'Unfallschaden', groesse: 'Größe', preis_pro_qm: 'Preis pro m²',
  km: 'Kilometerstand', ez: 'Erstzulassung', power: 'Leistung (PS)',
  leistung: 'Leistung (PS)', hubraum: 'Hubraum (ccm)', qm: 'Wohnfläche (m²)',
  zimmer: 'Zimmer', anzahl_mitbewohner: 'Mitbewohner', baujahr: 'Baujahr',
  verfuegbarm: 'Monat', verfuegbary: 'Jahr',
};

// art_s always comes first so the primary category attribute is prominent
const ATTR_SORT_ORDER: Record<string, number> = { art_s: 0 };

export function getLabel(key: string, def?: CatalogDefinition): string {
  if (def?.text) return def.text;
  const base = (key.split('.').pop() ?? key).replace(/__v\d+$/, '').replace(/_[sbid]$/, '');
  return LABEL_DE[base] ?? (base.charAt(0).toUpperCase() + base.slice(1));
}

export function shortKey(key: string): string {
  const k = key.includes('.') ? key.split('.').pop()! : key;
  return k.replace(/__v\d+$/, '');
}

/** Short key without the type suffix (device_equipment_s → device_equipment): how job issues name an attribute. */
export const attrBase = (key: string): string => shortKey(key).replace(/_[sbid]$/, '');

/** Set an attribute under its short key; an empty value removes it (never writes '' to the YAML). */
export function setAttrValue(values: Record<string, string>, key: string, val: string): Record<string, string> {
  const next = { ...values };
  if (val === '') {
    delete next[key];
    delete next[shortKey(key)];
  } else {
    next[shortKey(key)] = val;
  }
  return next;
}

type CatalogLike = Pick<CatalogEntry, 'attributes' | 'shared' | 'order'>;

const NUMBER_TYPES: Record<string, 'int' | 'decimal'> = { INT: 'int', UNFORMATTED_INT: 'int', DECIMAL: 'decimal' };

function numberKindOf(key: string, def: CatalogDefinition): 'int' | 'decimal' | undefined {
  const fromCatalog = def.attribute_type ? NUMBER_TYPES[def.attribute_type] : undefined;
  if (fromCatalog) return fromCatalog;
  if (key.endsWith('_d')) return 'decimal';
  if (key.endsWith('_i')) return 'int';
  return undefined;
}

function typeOf(key: string, def: CatalogDefinition): ResolvedAttribute['type'] {
  if (key.endsWith('_b') || def.type === 'boolean' || def.attribute_type === 'BOOLEAN') return 'boolean';
  if (def.type === 'range') return 'range';
  // Numbers with a fixed option list (e.g. 1-10 flatmates) are dropdowns.
  if (numberKindOf(key, def)) return def.options?.length ? 'select' : 'number';
  return 'select';
}

function describeAttr(key: string, def: CatalogDefinition): ResolvedAttribute {
  const type = typeOf(key, def);
  return {
    key,
    label: getLabel(key, def),
    options: def.options ? [...def.options] : undefined,
    type,
    required: def.required === true,
    unit: def.unit,
    group: def.group,
    numberKind: type === 'number' ? numberKindOf(key, def) : undefined,
    dependsOn: def.depends_on,
    optionsBy: def.options_by,
  };
}

function isDerived(key: string): boolean {
  return shortKey(key) in DERIVED_ATTRIBUTES;
}

export function resolveAttributes(
  entry: CatalogLike,
  shared: Record<string, CatalogDefinition>,
  category: string,
): ResolvedAttribute[] {
  const result: ResolvedAttribute[] = [];
  const skipKeys = new Set<string>();
  const catSlug = category.split('/').pop() ?? '';
  const refs = entry.shared ?? [];

  // Pair a month part with its year part (same part_of) as one month-year attribute that writes both keys.
  for (const ref of refs) {
    const monthDef = shared[ref];
    if (monthDef?.attribute_type !== 'YEAR_MONTH.month' || monthDef.part_of === undefined) continue;
    const yearRef = refs.find((r) => r !== ref && shared[r]?.attribute_type === 'YEAR_MONTH.year' && shared[r].part_of === monthDef.part_of);
    if (!yearRef) continue;
    const yearDef = shared[yearRef];
    result.push({
      key: ref, yearKey: yearRef, label: monthDef.part_of_label ?? getLabel(ref, monthDef), type: 'month-year',
      partLabels: { month: getLabel(ref, monthDef), year: getLabel(yearRef, yearDef) },
      options: monthDef.options, yearOptions: yearDef?.options,
      required: monthDef.required === true || yearDef?.required === true,
      group: monthDef.group,
    });
    skipKeys.add(ref);
    skipKeys.add(yearRef);
  }

  // Deduplicate shared refs with the same short key (e.g. zubehoer.art_s + pferde.art_s + fische.art_s).
  // Prefer the ref whose namespace matches the last category segment:
  //   category "130/313/pferde" → prefer "pferde.art_s" over "zubehoer.art_s" or "fische.art_s"
  const seenShort = new Map<string, number>();
  for (const ref of refs) {
    if (skipKeys.has(ref) || isDerived(ref)) continue;
    const def = shared[ref];
    if (!def) continue;
    const short = shortKey(ref);
    const existingIdx = seenShort.get(short);
    if (existingIdx !== undefined) {
      const namespace = ref.split('.')[0];
      if (namespace === catSlug) result[existingIdx] = describeAttr(ref, def);
    } else {
      seenShort.set(short, result.length);
      result.push(describeAttr(ref, def));
    }
  }

  for (const attr of entry.attributes ?? []) {
    const key = attr.attribute_key;
    if (skipKeys.has(key) || isDerived(key)) continue;
    result.push(describeAttr(key, attr));
  }

  // Catalog form order wins; without it art_s leads and the rest keeps catalog order.
  const order = entry.order;
  if (order?.length) {
    const rank = new Map(order.map((k, i) => [k, i]));
    const rankOf = (a: ResolvedAttribute) => rank.get(a.key) ?? order.length;
    result.sort((a, b) => rankOf(a) - rankOf(b));
  } else {
    result.sort((a, b) => (ATTR_SORT_ORDER[shortKey(a.key)] ?? 1) - (ATTR_SORT_ORDER[shortKey(b.key)] ?? 1));
  }

  return result;
}

/**
 * Required fields the bot fills from a regular ad field (see DERIVED_ATTRIBUTES). They never appear in
 * the form's attribute list, so the required-field check asks for them separately.
 */
export function derivedRequiredAttributes(
  entry: CatalogLike,
  shared: Record<string, CatalogDefinition>,
): ResolvedAttribute[] {
  const found = new Map<string, ResolvedAttribute>();
  for (const ref of entry.shared ?? []) {
    const def = shared[ref];
    if (def?.required === true && isDerived(ref) && !found.has(shortKey(ref))) found.set(shortKey(ref), describeAttr(ref, def));
  }
  for (const attr of entry.attributes ?? []) {
    if (attr.required === true && isDerived(attr.attribute_key) && !found.has(shortKey(attr.attribute_key))) {
      found.set(shortKey(attr.attribute_key), describeAttr(attr.attribute_key, attr));
    }
  }
  return [...found.values()];
}

export interface AttributeSection {
  group?: string;
  attrs: ResolvedAttribute[];
}

/** Sections in order of each group's first field; fields keep their resolved order. */
export function groupAttributes(attrs: ResolvedAttribute[]): AttributeSection[] {
  const sections: AttributeSection[] = [];
  const byGroup = new Map<string | undefined, AttributeSection>();
  for (const attr of attrs) {
    let section = byGroup.get(attr.group);
    if (!section) {
      section = { group: attr.group, attrs: [] };
      byGroup.set(attr.group, section);
      sections.push(section);
    }
    section.attrs.push(attr);
  }
  return sections;
}

/**
 * Drop attribute keys the category does not define. Derived keys (e.g. an older `versand_s`) stay
 * untouched. Returns the same object when nothing is dropped.
 */
export function pruneOrphanAttrs(values: Record<string, string>, attrs: ResolvedAttribute[]): Record<string, string> {
  const valid = new Set<string>();
  for (const a of attrs) {
    valid.add(shortKey(a.key));
    if (a.yearKey) valid.add(shortKey(a.yearKey));
  }
  const keep = (k: string) => valid.has(shortKey(k)) || isDerived(k);
  if (Object.keys(values).every(keep)) return values;
  const cleaned: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    if (keep(k)) cleaned[shortKey(k)] = v;
  }
  return cleaned;
}

export type ParentOptions = (parentShortKey: string) => CatalogOption[] | undefined;

// The chosen parent value as the catalog names it: brand fields store display text, the catalog
// refers to the option value.
function parentOptionValue(raw: string, options: CatalogOption[] | undefined): string {
  const lc = raw.toLowerCase();
  return options?.find((o) => o.value === raw || o.text.toLowerCase() === lc)?.value ?? raw;
}

/**
 * Visibility and options of a field that follows a parent value. Without `depends_on` the field is
 * always visible; without a chosen parent value it stays hidden. `options` is the base list, used
 * when `options_by` has no list for the chosen parent value.
 */
export function resolveDependent(
  spec: { dependsOn?: DependsOn[]; optionsBy?: OptionsBy; options?: CatalogOption[] },
  values: Record<string, string>,
  parentOptions: ParentOptions,
): { visible: boolean; options: CatalogOption[] | undefined } {
  const parentValue = (parentKey: string): string | undefined => {
    const sk = shortKey(parentKey);
    const raw = values[sk] ?? values[parentKey];
    return raw === undefined || raw === '' ? undefined : parentOptionValue(raw, parentOptions(sk));
  };
  const visible = !spec.dependsOn || spec.dependsOn.some((d) => parentValue(d.key) === d.value);
  if (!visible) return { visible: false, options: undefined };
  for (const parentKey of Object.keys(spec.optionsBy ?? {})) {
    const chosen = parentValue(parentKey);
    const list = chosen === undefined ? undefined : spec.optionsBy?.[parentKey][chosen];
    if (list) return { visible: true, options: list };
  }
  return { visible: true, options: spec.options };
}

/** Fields to show for the current values: dependent fields hide until their parent matches, and take the parent's option list. */
export function visibleAttributes(attrs: ResolvedAttribute[], values: Record<string, string>): ResolvedAttribute[] {
  const parentOptions: ParentOptions = (sk) => attrs.find((a) => shortKey(a.key) === sk)?.options;
  const result: ResolvedAttribute[] = [];
  for (const a of attrs) {
    if (!a.dependsOn && !a.optionsBy) { result.push(a); continue; }
    const { visible, options } = resolveDependent(a, values, parentOptions);
    if (visible) result.push(options === a.options ? a : { ...a, options });
  }
  return result;
}

// Brand fields are stored as display text (or, in older ads, as the option value): accept both.
export function optionMatches(key: string, options: CatalogOption[], value: string): boolean {
  const lc = value.toLowerCase();
  const byText = INPUT_COMBOBOX_KEYS.has(shortKey(key));
  return options.some((o) => o.value === value || (byText && o.text.toLowerCase() === lc));
}

/**
 * Remove values of dependent fields that no longer apply (field hidden because the parent changed, or value not among the chosen parent
 * value's options); other values are untouched. With `changedKey` only that field's dependents (transitively) are checked.
 * Returns the same object when nothing is removed.
 */
export function pruneInvalidDependents(values: Record<string, string>, attrs: ResolvedAttribute[], changedKey?: string): Record<string, string> {
  const dependents = attrs.filter((a) => a.dependsOn || a.optionsBy);
  if (dependents.length === 0) return values;
  const changed = changedKey === undefined ? null : new Set([shortKey(changedKey)]);
  const parentsOf = (a: ResolvedAttribute) => [
    ...(a.dependsOn ?? []).map((d) => shortKey(d.key)),
    ...Object.keys(a.optionsBy ?? {}).map(shortKey),
  ];
  let current = values;
  // A removed child can hide its own children: repeat until stable.
  for (let pass = 0; pass <= dependents.length; pass++) {
    const visible = new Map(visibleAttributes(attrs, current).map((a) => [shortKey(a.key), a]));
    const next = { ...current };
    for (const a of dependents) {
      const sk = shortKey(a.key);
      const value = next[sk];
      if (value === undefined || (changed && !parentsOf(a).some((p) => changed.has(p)))) continue;
      const shown = visible.get(sk);
      if (!shown || (shown.options?.length && !optionMatches(a.key, shown.options, value))) {
        delete next[sk];
        changed?.add(sk);
      }
    }
    if (Object.keys(next).length === Object.keys(current).length) return current;
    current = next;
  }
  return current;
}

// Does a stored value fit the field in the new category? Numbers only need the field.
function valueFits(attr: ResolvedAttribute, key: string, value: string): boolean {
  if (attr.type === 'boolean') return value === 'true' || value === 'false';
  if (attr.type === 'month-year') {
    const options = shortKey(key) === shortKey(attr.key) ? attr.options : attr.yearOptions;
    return !options?.length || options.some((o) => o.value === value);
  }
  if (attr.type !== 'select') return true;
  const all = [...(attr.options ?? []), ...Object.values(attr.optionsBy ?? {}).flatMap((byValue) => Object.values(byValue).flat())];
  return all.length === 0 || optionMatches(attr.key, all, value);
}

export interface CarryOver {
  /** Values that fit the new category. */
  values: Record<string, string>;
  /** Short keys of the values that were removed. */
  dropped: string[];
}

/**
 * Category change by the user: keep every value whose field exists in the new category and whose
 * value is allowed there (dependent fields included); everything else is reported as dropped.
 * Derived keys (e.g. `versand_s`) stay untouched.
 */
export function carryOverAttributes(values: Record<string, string>, nextAttrs: ResolvedAttribute[]): CarryOver {
  const fields = new Map<string, ResolvedAttribute>();
  for (const a of nextAttrs) {
    fields.set(shortKey(a.key), a);
    if (a.yearKey) fields.set(shortKey(a.yearKey), a);
  }
  const fitting: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) {
    const attr = fields.get(shortKey(k));
    if (isDerived(k) || (attr && valueFits(attr, k, v))) fitting[k] = v;
  }
  const kept = pruneInvalidDependents(fitting, nextAttrs);
  const dropped = Object.keys(values).filter((k) => !(k in kept)).map(shortKey);
  return { values: kept, dropped };
}

/** Toast text for values a category change removed; null when everything fit. */
export function carryOverNotice(dropped: string[], labels: Record<string, string>): string | null {
  if (dropped.length === 0) return null;
  const names = dropped.map((k) => labels[k] ?? k).join(', ');
  return dropped.length === 1
    ? `1 Angabe passt nicht zur neuen Kategorie: ${names}.`
    : `${dropped.length} Angaben passen nicht zur neuen Kategorie: ${names}.`;
}

/**
 * A derived attribute counts as filled when its source ad field is set (and not NOT_APPLICABLE).
 * Non-derived keys have nothing to check.
 */
export function derivedRequirementMet(key: string, ad: { shipping_type?: string | null }): boolean {
  const source = DERIVED_ATTRIBUTES[shortKey(key)];
  if (!source) return true;
  const value = ad[source];
  return !!value && value !== 'NOT_APPLICABLE';
}

/**
 * The number inside typed text, reduced to digits, dots and commas: a leading prefix ("ca. 65") is
 * skipped, the text stops at the first letter ("65 m2"). Empty when there is no number. The one place
 * that decides what part of the input counts as the number (sanitizeNumberInput and the field checks).
 */
export function numberText(raw: string): string {
  const start = raw.search(/[.,]\d|\d/);
  if (start === -1) return '';
  return raw.slice(start).split(/\p{L}/u)[0].replace(/[^\d.,]/g, '');
}

/**
 * Normalize typed German number input to the stored form. int: dots are thousands separators, a comma ends the integer part.
 * decimal: with a comma, dots are thousands separators and the comma the decimal separator; without one, a single dot followed by
 * exactly three digits is a thousands separator ("1.200", not after a leading zero), any other single dot is the decimal point.
 */
export function sanitizeNumberInput(raw: string, kind: 'int' | 'decimal'): string {
  const text = numberText(raw);
  if (!text) return '';
  const comma = text.indexOf(',');
  const digits = (s: string) => s.replace(/\D/g, '');
  if (kind === 'int') return digits(comma === -1 ? text : text.slice(0, comma));

  let intPart: string;
  let frac = '';
  if (comma !== -1) {
    intPart = digits(text.slice(0, comma));
    frac = digits(text.slice(comma + 1));
  } else if ((text.match(/\./g) ?? []).length === 1) {
    const [head, tail] = text.split('.');
    if (tail.length === 3 && head !== '' && head !== '0') intPart = head + tail;
    else { intPart = head; frac = tail; }
  } else {
    intPart = digits(text);
  }
  frac = frac.replace(/0+$/, '');
  if (!frac) return intPart;
  return `${intPart || '0'}.${frac}`;
}

/** Short key -> label for every stored key of the attributes (both parts of a month-year pair). */
export function attrLabels(attrs: ResolvedAttribute[]): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const a of attrs) {
    if (a.type === 'month-year' && a.yearKey && a.partLabels) {
      labels[shortKey(a.key)] = a.partLabels.month;
      labels[shortKey(a.yearKey)] = a.partLabels.year;
    } else {
      labels[shortKey(a.key)] = a.label;
    }
  }
  return labels;
}

/** Stored number as shown in the field: German decimal comma. */
export function storedNumberText(stored: string): string {
  return stored.replace('.', ',');
}

/**
 * A stored value missing from the option list (e.g. a year the catalog no longer offers) stays
 * visible as an extra selected option instead of silently showing "Keine Angabe".
 */
export function withStoredValue(options: SelectOption[], value: string | undefined): SelectOption[] {
  if (!value || options.some((o) => o.value === value)) return options;
  return [...options, { value, label: `${value} (nicht mehr angeboten)` }];
}

/** Display form of a stored value: numbers with a unit use German formatting ("65,5 m²"). */
export function formatAttrValue(value: string, unit?: string): string {
  if (!unit) return value;
  const n = Number(value);
  const shown = value.trim() !== '' && Number.isFinite(n)
    ? new Intl.NumberFormat('de-DE', { maximumFractionDigits: 20 }).format(n)
    : value;
  return `${shown} ${unit}`;
}

/**
 * The unit worth showing inside a number field: only a real unit („m²“, „km“). A unit that repeats the
 * label („Etage … Etage“) or is the counting word the label already contains („Schlafzimmer … Zimmer“) says nothing.
 */
export function fieldUnit(unit: string | undefined, label: string): string | undefined {
  const u = unit?.trim();
  if (!u) return undefined;
  const l = label.toLowerCase();
  const lower = u.toLowerCase();
  if (l === lower) return undefined;
  const isWord = u.length >= 4 && /^\p{L}+$/u.test(u);
  return isWord && l.includes(lower) ? undefined : u;
}
