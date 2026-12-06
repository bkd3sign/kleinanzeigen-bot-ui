import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Catalog } from '@/types/catalog';
import { ApiError } from '@/lib/security/validation';
import { applyAdUpdates } from '@/lib/yaml/ads';
import { resolveAttributes, sanitizeNumberInput, shortKey, type ResolvedAttribute } from '../category-attributes';
import {
  attributeFormErrors,
  hardError,
  invalidNumbers,
  REQUIRED_MESSAGE,
  rejectedFields,
  attributesChanged,
  requiredMissing,
  softHint,
  stripReportedKeys,
  storedNumberValue,
  UNIT_HINT_MAX,
} from '../attribute-checks';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const attrsOf = (category: string) => resolveAttributes(catalog.categories[category], catalog.shared_attributes, category);
const attr = (category: string, short: string) => attrsOf(category).find((a) => shortKey(a.key) === short)!;

const WOHNFLAECHE = attr('195/203', 'qm_d');
const intField: ResolvedAttribute = { key: 'autos.km_i', label: 'Kilometerstand', type: 'number', numberKind: 'int', required: false, unit: 'km' };
const labels = (list: ResolvedAttribute[]) => list.map((a) => a.label);

describe('hardError', () => {
  it('65,5,5 is not a number', () => {
    expect(hardError(WOHNFLAECHE, '65,5,5')).toBe('Das ist keine gültige Zahl');
    expect(hardError(WOHNFLAECHE, '1.5.5')).toBe('Das ist keine gültige Zahl');
  });

  it('3,5 is no whole number', () => {
    expect(hardError(intField, '3,5')).toBe('Bitte eine ganze Zahl eingeben');
    expect(hardError(intField, '3')).toBeNull();
    expect(hardError(intField, '1.500')).toBeNull();
    expect(hardError(intField, '3,0')).toBeNull();
  });

  it('accepts what German users type for decimals', () => {
    for (const ok of ['65', '65,5', '1.200,5', '1.200', '0,5', ',5', '65.5', 'ca. 65', '65 m²']) expect(hardError(WOHNFLAECHE, ok)).toBeNull();
  });

  it('refuses negative values and text without a number', () => {
    expect(hardError(WOHNFLAECHE, '-5')).toBe('Der Wert darf nicht negativ sein');
    expect(hardError(WOHNFLAECHE, 'abc')).toBe('Bitte eine Zahl eingeben');
  });

  it('empty: required fails, optional passes', () => {
    expect(hardError(WOHNFLAECHE, '')).toBe(REQUIRED_MESSAGE);
    expect(hardError(intField, '  ')).toBeNull();
  });

  it('agrees with sanitizeNumberInput: everything it accepts reads as a number, and invalid text is kept as typed', () => {
    for (const raw of ['65', '65,5', '1.200,5', '0.500', '65 m²', 'ca. 65', '1.200', '650,-', '1.200,-', '65,']) {
      expect(hardError(WOHNFLAECHE, raw)).toBeNull();
      expect(sanitizeNumberInput(raw, 'decimal')).not.toBe('');
      expect(storedNumberValue(WOHNFLAECHE, raw)).toBe(sanitizeNumberInput(raw, 'decimal'));
    }
    expect(storedNumberValue(WOHNFLAECHE, '65,5,5')).toBe('65,5,5');
    expect(storedNumberValue(intField, '3,5')).toBe('3,5');
    expect(storedNumberValue(WOHNFLAECHE, '')).toBe('');
  });

  it('a normalized stored value passes the check again', () => {
    for (const raw of ['65,5', '1.200,5', '0,25', '1.125,125']) {
      const stored = storedNumberValue(WOHNFLAECHE, raw);
      expect(hardError(WOHNFLAECHE, stored)).toBeNull();
    }
  });
});

describe('softHint', () => {
  it('6500 m² gives a hint but saves', () => {
    expect(hardError(WOHNFLAECHE, '6500 m²')).toBeNull();
    expect(softHint(WOHNFLAECHE, '6500 m²')).toContain('Ungewöhnlich hoch für m²');
    expect(storedNumberValue(WOHNFLAECHE, '6500 m²')).toBe('6500');
  });

  it('stays silent for plausible values, empty text, invalid text and fields without a unit', () => {
    expect(softHint(WOHNFLAECHE, '65')).toBeNull();
    expect(softHint(WOHNFLAECHE, '1.000')).toBeNull();
    expect(softHint(WOHNFLAECHE, '')).toBeNull();
    expect(softHint(WOHNFLAECHE, '6500,5,5')).toBeNull();
    expect(softHint({ ...WOHNFLAECHE, unit: undefined }, '6500')).toBeNull();
  });

  it('uses one table for the thresholds', () => {
    expect(UNIT_HINT_MAX).toEqual({ 'm²': 1000, '€': 100000, km: 1000000, PS: 2000, Zimmer: 30 });
    expect(softHint(intField, '1.000.001')).not.toBeNull();
    expect(softHint(intField, '1.000.000')).toBeNull();
    expect(softHint({ ...WOHNFLAECHE, unit: 'Zimmer' }, '31')).not.toBeNull();
  });
});

describe('rejectedFields', () => {
  const attrs = attrsOf('195/203');

  it('rejection is shown at its field, with the field\'s own message', () => {
    expect(rejectedFields('Validierung des Anzeigenformulars fehlgeschlagen: Wohnfläche: Bitte gib einen Wert ein', attrs))
      .toEqual([{ key: 'wohnung_mieten.qm_d', message: 'Bitte gib einen Wert ein' }]);
    expect(rejectedFields('Wohnfläche: Bitte gib einen Wert ein', attrs)).toEqual([{ key: 'wohnung_mieten.qm_d', message: 'Bitte gib einen Wert ein' }]);
    expect(rejectedFields('wohnfläche *: zu groß', attrs)).toEqual([{ key: 'wohnung_mieten.qm_d', message: 'zu groß' }]);
  });

  it('maps every field of a "; "-joined list', () => {
    const konsolen = attrsOf('161/279');
    expect(rejectedFields('Art: Bitte gib einen Wert ein.; Zustand: Bitte gib einen Wert ein.', konsolen)).toEqual([
      { key: expect.stringMatching(/art_s$/), message: 'Bitte gib einen Wert ein.' },
      { key: expect.stringMatching(/condition_s$/), message: 'Bitte gib einen Wert ein.' },
    ]);
  });

  it('is empty for a label of no field and for messages without a label', () => {
    expect(rejectedFields('Bitte gib eine Beschreibung ein', attrs)).toEqual([]);
    expect(rejectedFields('Gartengröße: ungültig', attrs)).toEqual([]);
    expect(rejectedFields(': leer', attrs)).toEqual([]);
  });

  it('names the year part of a month-year field by its year key', () => {
    const autos = attrsOf('210/216');
    const pair = autos.find((a) => a.type === 'month-year')!;
    expect(rejectedFields(`${pair.partLabels!.year}: ungültig`, autos)).toEqual([{ key: pair.yearKey, message: 'ungültig' }]);
    expect(rejectedFields(`${pair.partLabels!.month}: ungültig`, autos)).toEqual([{ key: pair.key, message: 'ungültig' }]);
  });

  it('matches a reported field key before the label', () => {
    expect(rejectedFields('Wohnfläche [wohnung_mieten.qm]: Bitte gib einen Wert ein', attrs))
      .toEqual([{ key: 'wohnung_mieten.qm_d', message: 'Bitte gib einen Wert ein' }]);
    expect(rejectedFields('Anderes Label [qm]: zu groß', attrs)).toEqual([{ key: 'wohnung_mieten.qm_d', message: 'zu groß' }]);
    expect(rejectedFields('Anderes Label [wohnung_kaufen.qm]: zu klein', attrs)).toEqual([{ key: 'wohnung_mieten.qm_d', message: 'zu klein' }]);
  });

  it('falls back to the label when the key names no attribute, and ignores segments without a match', () => {
    expect(rejectedFields('Wohnfläche [unbekannt.xyz]: leer', attrs)).toEqual([{ key: 'wohnung_mieten.qm_d', message: 'leer' }]);
    expect(rejectedFields('Titel: zu kurz', attrs)).toEqual([]);
    expect(rejectedFields('Titel [title]: zu kurz', attrs)).toEqual([]);
  });

  it('names the year key for a month-year part reported with its key', () => {
    const autos = attrsOf('210/216');
    const pair = autos.find((a) => a.type === 'month-year')!;
    const yearBase = pair.yearKey!.replace(/_[sbid]$/, '');
    expect(rejectedFields(`Anderes Label [${yearBase}]: ungültig`, autos)).toEqual([{ key: pair.yearKey, message: 'ungültig' }]);
  });

  it('strips reported keys from the labels of a "; "-joined rejection', () => {
    expect(stripReportedKeys('Typ [fahrraeder.type]: leer.; Zustand [x.condition]: leer.')).toBe('Typ: leer.; Zustand: leer.');
    expect(stripReportedKeys('Titel: [kaputt]')).toBe('Titel: [kaputt]');
  });
});

describe('attributesChanged', () => {
  const stored = { category: '195/196', special_attributes: { qm_d: '65', zimmer_d: 2 } };

  it('ignores key order, empty values, key prefixes and number/string', () => {
    expect(attributesChanged(stored, { category: '195/196', special_attributes: { zimmer_d: '2', 'wohnung_kaufen.qm_d': '65', art_s: '' } })).toBe(false);
    expect(attributesChanged({ category: 'x' }, { category: 'x', special_attributes: {} })).toBe(false);
    expect(attributesChanged({ category: 'x', special_attributes: null }, { category: 'x', special_attributes: undefined })).toBe(false);
  });

  it('detects a changed category, value, added or removed attribute', () => {
    expect(attributesChanged(stored, { ...stored, category: '195/203' })).toBe(true);
    expect(attributesChanged(stored, { ...stored, special_attributes: { qm_d: '66', zimmer_d: '2' } })).toBe(true);
    expect(attributesChanged(stored, { ...stored, special_attributes: { qm_d: '65' } })).toBe(true);
    expect(attributesChanged(stored, { ...stored, special_attributes: { ...stored.special_attributes, art_s: 'a' } })).toBe(true);
  });
});

describe('requiredMissing', () => {
  it('lists required fields without a value', () => {
    expect(labels(requiredMissing({ category: '195/196', special_attributes: {}, shipping_type: 'PICKUP' }, catalog))).toEqual(['Wohnfläche', 'Zimmer']);
    expect(requiredMissing({ category: '195/196', special_attributes: { qm_d: '65', zimmer_d: '2' }, shipping_type: 'PICKUP' }, catalog)).toEqual([]);
  });

  it('hidden required field does not block', () => {
    const art = attr('130/313', 'art_s');
    const other = art.options!.find((o) => o.value !== 'pferde')!.value;
    const base = { category: '130/313', shipping_type: 'SHIPPING' };
    expect(labels(requiredMissing({ ...base, special_attributes: { art_s: other } }, catalog))).not.toContain(attr('130/313', 'type_s').label);
    expect(labels(requiredMissing({ ...base, special_attributes: { art_s: 'pferde' } }, catalog))).toContain(attr('130/313', 'type_s').label);
  });

  it('pinned brand counts as filled', () => {
    // 161/173/apple fixes art_s to a single option: an empty form has nothing left to fill.
    expect(requiredMissing({ category: '161/173/apple', special_attributes: {}, shipping_type: 'SHIPPING' }, catalog)).toEqual([]);
  });

  it('a required Versand field is met by a shipping type other than NOT_APPLICABLE and comes last', () => {
    const miss = (shipping_type: unknown) => requiredMissing({ category: '210/306', special_attributes: {}, shipping_type }, catalog);
    expect(miss('PICKUP')).toEqual([]);
    expect(miss('SHIPPING')).toEqual([]);
    expect(miss('NOT_APPLICABLE').map((a) => shortKey(a.key))).toEqual(['versand_s']);
    expect(miss(undefined).map((a) => shortKey(a.key))).toEqual(['versand_s']);
    const both = requiredMissing({ category: '195/196', special_attributes: {}, shipping_type: undefined }, catalog);
    expect(both.map((a) => shortKey(a.key))).toEqual(['qm_d', 'zimmer_d']);
  });

  it('reads keys with a category prefix and numeric YAML values', () => {
    expect(requiredMissing({ category: '195/196', special_attributes: { 'wohnung_kaufen.qm_d': 65, zimmer_d: 2 }, shipping_type: 'PICKUP' }, catalog)).toEqual([]);
  });

  it('is empty for unknown or missing categories', () => {
    expect(requiredMissing({ category: 'nope', special_attributes: {} }, catalog)).toEqual([]);
    expect(requiredMissing({}, catalog)).toEqual([]);
  });

  it('needs both parts of a required month-year field', () => {
    const autos = attrsOf('210/216');
    const pair = autos.find((a) => a.type === 'month-year' && a.required)!;
    const month = pair.options![0].value;
    const result = requiredMissing({ category: '210/216', special_attributes: { [shortKey(pair.key)]: month }, shipping_type: 'SHIPPING' }, catalog);
    expect(result.map((a) => a.key)).toContain(pair.key);
  });
});

describe('attributeFormErrors / invalidNumbers', () => {
  it('form save without required field is refused', () => {
    const errors = attributeFormErrors({ category: '195/196', special_attributes: { qm_d: '65' }, shipping_type: 'PICKUP' }, catalog);
    expect(errors.special_attributes).toBe(`${REQUIRED_MESSAGE}: Zimmer`);
    expect(errors.shipping_type).toBeUndefined();
  });

  it('points a missing Versand field at the shipping type', () => {
    const errors = attributeFormErrors({ category: '210/306', special_attributes: {}, shipping_type: 'NOT_APPLICABLE' }, catalog);
    expect(errors.shipping_type).toBe('Pflichtfeld – bitte Versandart wählen');
    expect(errors.special_attributes).toBeUndefined();
  });

  it('refuses a typed invalid number and passes a complete ad', () => {
    const bad = { category: '195/196', special_attributes: { qm_d: '65,5,5', zimmer_d: '2' }, shipping_type: 'PICKUP' };
    expect(invalidNumbers(bad, catalog)).toHaveLength(1);
    expect(attributeFormErrors(bad, catalog).special_attributes).toContain('Wohnfläche');
    expect(attributeFormErrors({ ...bad, special_attributes: { qm_d: '65.5', zimmer_d: '2' } }, catalog)).toEqual({});
  });

  it('template mode: required fields are not checked, a typed invalid number still is', () => {
    const tpl = { category: '195/196', special_attributes: { qm_d: '65,5,5' }, shipping_type: 'PICKUP' };
    const errors = attributeFormErrors(tpl, catalog, false);
    expect(errors.special_attributes).toContain('Ungültiger Wert');
    expect(attributeFormErrors({ ...tpl, special_attributes: {} }, catalog, false)).toEqual({});
  });
});

describe('applyAdUpdates required-field rule', () => {
  const ad = () => ({ category: '195/196', price: 100, price_type: 'FIXED', shipping_type: 'PICKUP', special_attributes: {} as Record<string, string> });

  it('api rejects attribute save without required field with 422', () => {
    const run = () => applyAdUpdates(ad(), { special_attributes: { qm_d: '65' } }, catalog);
    expect(run).toThrow(ApiError);
    try { run(); } catch (e) {
      expect((e as ApiError).statusCode).toBe(422);
      expect((e as ApiError).message).toBe('Pflichtfeld fehlt: Zimmer');
    }
  });

  it('a category change checks the new category', () => {
    expect(() => applyAdUpdates({ ...ad(), category: '195/203' }, { category: '195/196' }, catalog)).toThrow('Pflichtfeld fehlt: Wohnfläche, Zimmer');
  });

  it('price bulk edit on an ad missing a required field passes', () => {
    const target = ad();
    applyAdUpdates(target, { price: 80, price_type: 'NEGOTIABLE' }, catalog);
    applyAdUpdates(target, { shipping_type: 'SHIPPING', shipping_options: ['DHL_2'] }, catalog);
    applyAdUpdates(target, { active: false }, catalog);
    expect(target.price).toBe(80);
  });

  it('a complete save passes and writes the stripped keys', () => {
    const target = ad();
    applyAdUpdates(target, { category: '195/196', special_attributes: { 'wohnung_kaufen.qm_d': '65', zimmer_d: '2' } }, catalog);
    expect(target.special_attributes).toEqual({ qm_d: '65', zimmer_d: '2' });
  });

  it('bulk category change to a category with required fields is refused', () => {
    expect(() => applyAdUpdates({ category: '161/279', special_attributes: {}, shipping_type: 'PICKUP' }, { category: '195/196' }, catalog)).toThrow(ApiError);
  });

  it('without a catalog nothing is checked', () => {
    expect(() => applyAdUpdates(ad(), { special_attributes: {} }, null)).not.toThrow();
    expect(() => applyAdUpdates(ad(), { special_attributes: {} })).not.toThrow();
  });

  describe('older incomplete ad: only a change of category or attributes is blocked', () => {
    const older = () => ({ category: '195/196', price: 100, price_type: 'FIXED', shipping_type: 'PICKUP', special_attributes: { qm_d: '65' } as Record<string, string> });

    it('editing only the price saves (the editor sends the whole form)', () => {
      const target = older();
      applyAdUpdates(target, { category: '195/196', special_attributes: { qm_d: '65' }, price: 90 }, catalog);
      expect(target.price).toBe(90);
    });

    it('changing one attribute blocks until the required fields are filled', () => {
      expect(() => applyAdUpdates(older(), { category: '195/196', special_attributes: { qm_d: '70' } }, catalog)).toThrow('Pflichtfeld fehlt: Zimmer');
      const target = older();
      applyAdUpdates(target, { category: '195/196', special_attributes: { qm_d: '70', zimmer_d: '3' } }, catalog);
      expect(target.special_attributes).toEqual({ qm_d: '70', zimmer_d: '3' });
    });

    it('a typed invalid number is refused even when nothing else changed', () => {
      const target = { ...older(), special_attributes: { qm_d: '65,5,5' } };
      expect(() => applyAdUpdates(target, { category: '195/196', special_attributes: { qm_d: '65,5,5' }, price: 90 }, catalog)).toThrow('Ungültiger Wert');
    });

    it('an attribute the category no longer has, dropped by the save, is no change: the price alone saves', () => {
      const target = { ...older(), special_attributes: { qm_d: '65', device_equipment_s: 'x' } };
      applyAdUpdates(target, { category: '195/196', special_attributes: { qm_d: '65' }, price: 90 }, catalog);
      expect(target.price).toBe(90);
      expect(target.special_attributes).toEqual({ qm_d: '65' });
    });

    it('attributesChanged ignores gone attributes only with the catalog', () => {
      const stored = { category: '195/196', special_attributes: { qm_d: '65', device_equipment_s: 'x' } };
      const next = { category: '195/196', special_attributes: { qm_d: '65' } };
      expect(attributesChanged(stored, next, catalog)).toBe(false);
      expect(attributesChanged(stored, next)).toBe(true);
      expect(attributesChanged(stored, { ...next, special_attributes: { qm_d: '66' } }, catalog)).toBe(true);
    });
  });
});
