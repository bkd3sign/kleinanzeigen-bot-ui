import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolveAttributes, setAttrValue, groupAttributes, pruneOrphanAttrs, derivedRequirementMet, sanitizeNumberInput, storedNumberText, formatAttrValue, fieldUnit, attrLabels, withStoredValue, visibleAttributes, pruneInvalidDependents, carryOverAttributes, carryOverNotice, type ResolvedAttribute } from '../category-attributes';
import type { Catalog, CatalogDefinition, CatalogEntry } from '@/types/catalog';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const resolveReal = (category: string) => resolveAttributes(catalog.categories[category], catalog.shared_attributes, category);

function makeShared(opts: string[]): CatalogDefinition {
  return { options: opts.map((v) => ({ value: v, text: v })) };
}

describe('resolveAttributes', () => {
  it('returns single attribute when only one shared ref exists', () => {
    const shared: Record<string, CatalogDefinition> = {
      'pferde.art_s': makeShared(['Reitpferd', 'Fohlen']),
    };
    const entry: Pick<CatalogEntry, 'attributes' | 'shared'> = { attributes: [], shared: ['pferde.art_s'] };
    const result = resolveAttributes(entry, shared, '130/139/grosspferde');

    expect(result).toHaveLength(1);
    expect(result[0].key).toBe('pferde.art_s');
    expect(result[0].options).toHaveLength(2);
  });

  it('deduplicates shared refs with same short key, preferring category-matching namespace', () => {
    const shared: Record<string, CatalogDefinition> = {
      'zubehoer.art_s': makeShared(['Sattel', 'Halfter']),
      'pferde.art_s': makeShared(['Reitpferd', 'Fohlen']),
      'fische.art_s': makeShared(['Koi', 'Goldfisch']),
    };
    const entry: Pick<CatalogEntry, 'attributes' | 'shared'> = {
      attributes: [],
      shared: ['zubehoer.art_s', 'pferde.art_s', 'fische.art_s'],
    };

    const result = resolveAttributes(entry, shared, '130/313/pferde');
    const artAttrs = result.filter((a) => a.key.endsWith('art_s'));
    expect(artAttrs).toHaveLength(1);
    expect(artAttrs[0].key).toBe('pferde.art_s');
    expect(artAttrs[0].options?.map((o) => o.value)).toEqual(['Reitpferd', 'Fohlen']);
  });

  it('prefers fische.art_s for category ending in fische', () => {
    const shared: Record<string, CatalogDefinition> = {
      'zubehoer.art_s': makeShared(['Sattel']),
      'pferde.art_s': makeShared(['Reitpferd']),
      'fische.art_s': makeShared(['Koi', 'Goldfisch']),
    };
    const entry: Pick<CatalogEntry, 'attributes' | 'shared'> = {
      attributes: [],
      shared: ['zubehoer.art_s', 'pferde.art_s', 'fische.art_s'],
    };

    const result = resolveAttributes(entry, shared, '130/313/fische');
    const artAttrs = result.filter((a) => a.key.endsWith('art_s'));
    expect(artAttrs).toHaveLength(1);
    expect(artAttrs[0].key).toBe('fische.art_s');
  });

  it('keeps first ref when category slug matches none', () => {
    const shared: Record<string, CatalogDefinition> = {
      'zubehoer.art_s': makeShared(['Sattel']),
      'pferde.art_s': makeShared(['Reitpferd']),
      'fische.art_s': makeShared(['Koi']),
    };
    const entry: Pick<CatalogEntry, 'attributes' | 'shared'> = {
      attributes: [],
      shared: ['zubehoer.art_s', 'pferde.art_s', 'fische.art_s'],
    };

    const result = resolveAttributes(entry, shared, '130/313/sonstiges');
    const artAttrs = result.filter((a) => a.key.endsWith('art_s'));
    expect(artAttrs).toHaveLength(1);
    expect(artAttrs[0].key).toBe('zubehoer.art_s');
  });

  it('does not deduplicate attributes with different short keys', () => {
    const shared: Record<string, CatalogDefinition> = {
      'pferde.art_s': makeShared(['Reitpferd']),
      'pferde.condition_s': makeShared(['Neu', 'Gebraucht']),
    };
    const entry: Pick<CatalogEntry, 'attributes' | 'shared'> = {
      attributes: [],
      shared: ['pferde.art_s', 'pferde.condition_s'],
    };

    const result = resolveAttributes(entry, shared, '130/313/pferde');
    expect(result).toHaveLength(2);
  });

  it('handles inline attributes alongside shared refs', () => {
    const shared: Record<string, CatalogDefinition> = {
      'pferde.art_s': makeShared(['Reitpferd']),
    };
    const entry: Pick<CatalogEntry, 'attributes' | 'shared'> = {
      attributes: [{ attribute_key: 'farbe_s', options: [{ value: 'schwarz', text: 'Schwarz' }] }],
      shared: ['pferde.art_s'],
    };

    const result = resolveAttributes(entry, shared, '130/313/pferde');
    expect(result).toHaveLength(2);
    expect(result.map((a) => a.key)).toContain('pferde.art_s');
    expect(result.map((a) => a.key)).toContain('farbe_s');
  });
});

describe('setAttrValue', () => {
  it('stores a value under the short key', () => {
    expect(setAttrValue({ art_s: 'a' }, 'kleidung_damen.condition_s', 'ok')).toEqual({ art_s: 'a', condition_s: 'ok' });
  });
  // An empty string would reach the bot's condition dialog and fail ("Failed to set attribute").
  it('removes the key (short and full form) on an empty value, without mutating the input', () => {
    const input = { art_s: 'a', condition_s: 'ok', 'kleidung_damen.condition_s': 'ok' };
    expect(setAttrValue(input, 'kleidung_damen.condition_s', '')).toEqual({ art_s: 'a' });
    expect(input).toEqual({ art_s: 'a', condition_s: 'ok', 'kleidung_damen.condition_s': 'ok' });
    expect(setAttrValue({}, 'condition_s', '')).toEqual({});
  });
});

describe('catalog field descriptors', () => {
  it('required comes from the catalog', () => {
    const qm = resolveReal('195/203').find((a) => a.key === 'wohnung_mieten.qm_d');
    expect(qm?.required).toBe(true);
    expect(resolveReal('195/203').find((a) => a.key === 'wohnung_mieten.etage_i')?.required).toBe(false);
  });

  it('required follows the catalog, condition_s included', () => {
    const req = (required?: boolean) => resolveAttributes(
      { attributes: [], shared: ['x.condition_s'] },
      { 'x.condition_s': { text: 'Zustand', required, options: [{ value: 'a', text: 'A' }] } },
      'x',
    )[0].required;
    expect(req(true)).toBe(true);
    expect(req(false)).toBe(false);
    expect(req(undefined)).toBe(false);
  });

  it('unit is kept and numbers get their kind', () => {
    const attrs = resolveReal('195/203');
    const qm = attrs.find((a) => a.key === 'wohnung_mieten.qm_d');
    expect(qm?.unit).toBe('m²');
    expect(qm?.numberKind).toBe('decimal');
    expect(attrs.find((a) => a.key === 'wohnung_mieten.etage_i')?.numberKind).toBe('int');
    expect(resolveReal('210/216/bmw/3er').find((a) => a.key === 'autos.km_i')).toMatchObject({ unit: 'km', numberKind: 'int' });
  });

  it('maps UNFORMATTED_INT to int', () => {
    const [attr] = resolveAttributes(
      { attributes: [], shared: ['x.plz_i'] },
      { 'x.plz_i': { attribute_type: 'UNFORMATTED_INT', text: 'PLZ' } },
      'x',
    );
    expect(attr).toMatchObject({ type: 'number', numberKind: 'int' });
  });

  it('fields are grouped in form order', () => {
    const entry = { attributes: [], shared: ['a.x_s', 'a.y_b', 'a.z_s'], order: ['a.z_s', 'a.y_b', 'a.x_s'] };
    const shared: Record<string, CatalogDefinition> = {
      'a.x_s': { text: 'X', group: 'G1' },
      'a.y_b': { text: 'Y', group: 'G2' },
      'a.z_s': { text: 'Z', group: 'G2' },
    };
    const attrs = resolveAttributes(entry, shared, 'a');
    expect(attrs.map((a) => a.key)).toEqual(['a.z_s', 'a.y_b', 'a.x_s']);
    expect(groupAttributes(attrs).map((s) => [s.group, s.attrs.map((a) => a.key)])).toEqual([
      ['G2', ['a.z_s', 'a.y_b']],
      ['G1', ['a.x_s']],
    ]);
  });

  it('follows the real catalog order for a car category', () => {
    const keys = resolveReal('210/216').map((a) => a.key);
    expect(keys.slice(0, 3)).toEqual(['autos.marke_s', 'autos.km_i', 'autos.schaden_s']);
    expect(keys[keys.length - 1]).toBe('autos.model_s');
  });

  it('month and year parts load and save as two keys', () => {
    const attrs = resolveReal('210/216/bmw/3er');
    const ez = attrs.find((a) => a.type === 'month-year' && a.key === 'autos.ezm_i');
    expect(ez).toMatchObject({ yearKey: 'autos.ez_i', label: 'Erstzulassung', required: true });
    expect(ez?.options?.length).toBeGreaterThan(0);
    // Erstzulassung has no year list in the catalog (free year input); Verfügbar ab does
    expect(ez?.yearOptions ?? []).toHaveLength(0);
    expect(attrs.some((a) => a.key === 'autos.ez_i')).toBe(false);
    // loads: values stored under short keys
    expect(pruneOrphanAttrs({ ezm_i: '3', ez_i: '2015' }, attrs)).toEqual({ ezm_i: '3', ez_i: '2015' });
    // saves: each part is its own key
    expect(setAttrValue(setAttrValue({}, ez!.key, '3'), ez!.yearKey!, '2015')).toEqual({ ezm_i: '3', ez_i: '2015' });
  });

  it('YAML with verfuegbarm_i/verfuegbary_i from before still resolves', () => {
    const attrs = resolveReal('195/203');
    const av = attrs.find((a) => a.type === 'month-year');
    expect(av?.yearOptions?.length).toBeGreaterThan(0);
    expect(av).toMatchObject({ key: 'wohnung_mieten.verfuegbarm_i', yearKey: 'wohnung_mieten.verfuegbary_i' });
    expect(pruneOrphanAttrs({ verfuegbarm_i: '1', verfuegbary_i: '2027' }, attrs)).toEqual({ verfuegbarm_i: '1', verfuegbary_i: '2027' });
  });

  it('month-year label falls back to the month part text without part_of_label', () => {
    const [av] = resolveAttributes(
      { attributes: [], shared: ['x.m_i', 'x.y_i'] },
      {
        'x.m_i': { text: 'Beginn Monat', attribute_type: 'YEAR_MONTH.month', part_of: 'p' },
        'x.y_i': { text: 'Beginn Jahr', attribute_type: 'YEAR_MONTH.year', part_of: 'p' },
      },
      'x',
    );
    expect(av.label).toBe('Beginn Monat');
  });

  it('labels come from the catalog text, month and year parts separately', () => {
    const labels = attrLabels(resolveReal('210/216/bmw/3er'));
    expect(labels.km_i).toBe('Kilometerstand');
    expect(labels.ezm_i).toBe('Erstzulassungsmonat');
    expect(labels.ez_i).toBe('Erstzulassungsjahr');
    expect(attrLabels(resolveReal('195/203')).qm_d).toBe('Wohnfläche');
  });

  it('an old stored value outside the option list stays selectable', () => {
    const base = [{ value: '', label: 'Bitte wählen' }, { value: '2026', label: '2026' }];
    expect(withStoredValue(base, '2026')).toBe(base);
    expect(withStoredValue(base, '')).toBe(base);
    expect(withStoredValue(base, undefined)).toBe(base);
    expect(withStoredValue(base, '2025')).toEqual([...base, { value: '2025', label: '2025 (nicht mehr angeboten)' }]);
  });

  it('descriptions of options are kept', () => {
    const [attr] = resolveAttributes(
      { attributes: [], shared: ['x.condition_s'] },
      { 'x.condition_s': { options: [{ value: 'new', text: 'Neu', description: 'Originalverpackt' }] } },
      'x',
    );
    expect(attr.options?.[0].description).toBe('Originalverpackt');
  });
});

describe('derived attributes (versand_s)', () => {
  const shippable = ['161/173/apple', '161/173', '161'].find((c) => catalog.categories[c]?.shared?.some((r) => r.endsWith('versand_s')));

  it('versand_s required is met by shipping_type, never shown as attribute', () => {
    expect(shippable).toBeDefined();
    const attrs = resolveReal(shippable!);
    expect(attrs.some((a) => a.key.endsWith('versand_s'))).toBe(false);
    expect(derivedRequirementMet('wohnung.versand_s', { shipping_type: 'SHIPPING' })).toBe(true);
    expect(derivedRequirementMet('versand_s', { shipping_type: 'PICKUP' })).toBe(true);
    expect(derivedRequirementMet('versand_s', { shipping_type: 'NOT_APPLICABLE' })).toBe(false);
    expect(derivedRequirementMet('versand_s', {})).toBe(false);
    expect(derivedRequirementMet('art_s', { shipping_type: 'NOT_APPLICABLE' })).toBe(true);
  });

  it('old versand_s value survives a save', () => {
    const attrs = resolveReal(shippable!);
    const values = { versand_s: 'Versand', art_s: 'x' };
    const kept = pruneOrphanAttrs(values, attrs);
    expect(kept.versand_s).toBe('Versand');
    expect(setAttrValue(kept, 'art_s', 'y').versand_s).toBe('Versand');
  });
});

describe('pruneOrphanAttrs', () => {
  it('returns the same object when nothing is orphaned and drops unknown keys otherwise', () => {
    const attrs = resolveReal('195/203');
    const ok = { wohnungstyp_s: 'x' };
    expect(pruneOrphanAttrs(ok, attrs)).toBe(ok);
    expect(pruneOrphanAttrs({ wohnungstyp_s: 'x', bogus_s: 'y' }, attrs)).toEqual({ wohnungstyp_s: 'x' });
  });
});

describe('number helpers', () => {
  // int: dots are thousands separators, a comma ends the integer part
  it.each([
    ['12a3', '12'],
    ['65 m2', '65'],
    ['ca. 65', '65'],
    ['abc', ''],
    ['850,50', '850'],
    ['1.200', '1200'],
    ['1.200.000', '1200000'],
    ['', ''],
  ])('sanitizeNumberInput int %j -> %j', (raw, expected) => {
    expect(sanitizeNumberInput(raw, 'int')).toBe(expected);
  });

  // decimal: German input (comma) or plain point
  it.each([
    ['65,5', '65.5'],
    ['1.200,50', '1200.5'],
    ['1.200,', '1200'],
    ['65.5', '65.5'],
    ['1.200', '1200'],
    ['1.200.000', '1200000'],
    ['0.5', '0.5'],
    [',5', '0.5'],
    ['65.', '65'],
    ['0.500', '0.5'],
    ['.5', '0.5'],
    ['1.200.000,5', '1200000.5'],
    ['6a5,5', '6'],
    ['65 m2', '65'],
    ['ca. 65', '65'],
    ['ca. 65,5 m2', '65.5'],
    ['abc', ''],
    ['', ''],
  ])('sanitizeNumberInput decimal %j -> %j', (raw, expected) => {
    expect(sanitizeNumberInput(raw, 'decimal')).toBe(expected);
  });

  it('storedNumberText shows the stored value with a German comma', () => {
    expect(storedNumberText('65.5')).toBe('65,5');
    expect(storedNumberText('850')).toBe('850');
    expect(storedNumberText('')).toBe('');
  });

  it('formatAttrValue shows German decimals with the unit', () => {
    expect(formatAttrValue('65.5', 'm²')).toBe('65,5 m²');
    expect(formatAttrValue('150000', 'km')).toBe('150.000 km');
    expect(formatAttrValue('abc', 'km')).toBe('abc km');
    expect(formatAttrValue('2020')).toBe('2020');
  });

  it('fieldUnit keeps real units and drops those that repeat the label', () => {
    expect(fieldUnit('m²', 'Wohnfläche')).toBe('m²');
    expect(fieldUnit('km', 'Kilometerstand')).toBe('km');
    expect(fieldUnit('Etage', 'Etage')).toBeUndefined();
    expect(fieldUnit('Zimmer', 'Zimmer')).toBeUndefined();
    expect(fieldUnit('Zimmer', 'Schlafzimmer')).toBeUndefined();
    expect(fieldUnit('Zimmer', 'Badezimmer')).toBeUndefined();
    expect(fieldUnit('m', 'Zimmer')).toBe('m');
    expect(fieldUnit(undefined, 'Zimmer')).toBeUndefined();
    expect(fieldUnit('  ', 'Zimmer')).toBeUndefined();
  });
});

describe('dependent fields', () => {
  const optionValues = (attrs: ResolvedAttribute[], key: string) =>
    attrs.find((a) => a.key === key)?.options?.map((o) => o.value);

  it('console model follows the brand', () => {
    const attrs = resolveReal('161/279');
    const playstation = visibleAttributes(attrs, { art_s: 'playstation' });
    const atari = visibleAttributes(attrs, { art_s: 'atari' });
    expect(optionValues(playstation, 'konsolen.model_s')).toContain('ps5_slim');
    expect(optionValues(playstation, 'konsolen.model_s')).not.toContain('atari_2600');
    expect(optionValues(atari, 'konsolen.model_s')).toEqual(['atari_2600', 'atari_7800', 'other']);
  });

  it('model stays hidden until the parent is chosen', () => {
    expect(visibleAttributes(resolveReal('161/279'), {}).some((a) => a.key === 'konsolen.model_s')).toBe(false);
  });

  it('apple-only field hidden for other brands', () => {
    const attrs = resolveReal('161/278');
    expect(visibleAttributes(attrs, { brand_s: 'Lenovo' }).some((a) => a.key === 'notebooks.model_s')).toBe(false);
    // brand fields store the display text; the catalog names the option value
    expect(visibleAttributes(attrs, { brand_s: 'Apple' }).some((a) => a.key === 'notebooks.model_s')).toBe(true);
  });

  it('category-level model follows the car brand', () => {
    const attrs = resolveReal('210/216');
    expect(visibleAttributes(attrs, {}).some((a) => a.key === 'autos.model_s')).toBe(false);
    const bmw = visibleAttributes(attrs, { marke_s: 'BMW' }).find((a) => a.key === 'autos.model_s');
    expect(bmw?.options?.map((o) => o.value)).toContain('3er');
  });

  it('changing the parent clears a now invalid child value', () => {
    const attrs = resolveReal('161/279');
    expect(pruneInvalidDependents({ art_s: 'playstation', model_s: 'ps5_slim' }, attrs)).toEqual({ art_s: 'playstation', model_s: 'ps5_slim' });
    expect(pruneInvalidDependents({ art_s: 'atari', model_s: 'ps5_slim' }, attrs)).toEqual({ art_s: 'atari' });
    expect(pruneInvalidDependents({ model_s: 'ps5_slim', condition_s: 'new' }, attrs)).toEqual({ condition_s: 'new' });
  });

  it('leaves values without dependents untouched (same object)', () => {
    const values = { color_s: 'blau' };
    expect(pruneInvalidDependents(values, resolveReal('153/154/bademode'))).toBe(values);
  });

  describe('scoped to the changed field', () => {
    const attrs = resolveReal('161/279');
    const values = { art_s: 'nintendo', model_s: 'atari_2600', condition_s: 'new' };

    it('without a changed key every dependent is checked', () => {
      expect(pruneInvalidDependents(values, attrs)).toEqual({ art_s: 'nintendo', condition_s: 'new' });
    });

    it('an unrelated changed key leaves the child', () => {
      expect(pruneInvalidDependents(values, attrs, 'condition_s')).toBe(values);
    });

    it('the changed parent clears its child', () => {
      expect(pruneInvalidDependents(values, attrs, 'art_s')).toEqual({ art_s: 'nintendo', condition_s: 'new' });
    });

    it('a removed child clears its own children', () => {
      const chain = [
        { key: 'x.a_s', label: 'A', type: 'select' as const, required: false },
        { key: 'x.b_s', label: 'B', type: 'select' as const, required: false, dependsOn: [{ key: 'x.a_s', value: '1' }] },
        { key: 'x.c_s', label: 'C', type: 'select' as const, required: false, dependsOn: [{ key: 'x.b_s', value: 'b1' }] },
      ];
      expect(pruneInvalidDependents({ a_s: '2', b_s: 'b1', c_s: 'c1' }, chain, 'a_s')).toEqual({ a_s: '2' });
    });
  });
});

describe('carryOverAttributes', () => {
  it('3er to 5er keeps km, first registration and condition', () => {
    const values = { marke_s: 'BMW', model_s: '3er', km_i: '120000', ezm_i: '5', ez_i: '2015', schaden_s: 'nein' };
    const result = carryOverAttributes(values, resolveReal('210/216/bmw/5er'));
    expect(result.values).toEqual({ marke_s: 'BMW', km_i: '120000', ezm_i: '5', ez_i: '2015', schaden_s: 'nein' });
    expect(result.dropped).toEqual(['model_s']);
  });

  it('brand stored as option value fits the new category (alfa_romeo 147 to 156)', () => {
    const result = carryOverAttributes({ marke_s: 'alfa_romeo', model_s: '147', km_i: '90000' }, resolveReal('210/216/alfa_romeo/156'));
    expect(result.values).toEqual({ marke_s: 'alfa_romeo', km_i: '90000' });
    expect(result.dropped).toEqual(['model_s']);
  });

  it('a brand of another make is dropped in both stored forms', () => {
    const attrs = resolveReal('210/216/alfa_romeo/156');
    expect(carryOverAttributes({ marke_s: 'bmw' }, attrs).dropped).toEqual(['marke_s']);
    expect(carryOverAttributes({ marke_s: 'BMW' }, attrs).dropped).toEqual(['marke_s']);
  });

  it('bademode to sneaker drops what does not fit', () => {
    const values = { art_s: 'bademode', groesse_s: 'm', color_s: 'blau', condition_s: 'new' };
    const result = carryOverAttributes(values, resolveReal('153/159/sneaker_sportschuhe'));
    expect(result.values).toEqual({ color_s: 'blau', condition_s: 'new' });
    expect(result.dropped).toEqual(['art_s', 'groesse_s']);
  });

  it('keeps derived keys and booleans, drops invalid booleans', () => {
    const result = carryOverAttributes({ versand_s: 'x', navi_b: 'true', abs_b: 'maybe' }, resolveReal('210/216/bmw/5er'));
    expect(result.values).toEqual({ versand_s: 'x', navi_b: 'true' });
    expect(result.dropped).toEqual(['abs_b']);
  });

  it('notice names the removed fields', () => {
    expect(carryOverNotice(['groesse_s', 'art_s'], { groesse_s: 'Größe', art_s: 'Art' })).toBe('2 Angaben passen nicht zur neuen Kategorie: Größe, Art.');
    expect(carryOverNotice(['art_s'], { art_s: 'Art' })).toBe('1 Angabe passt nicht zur neuen Kategorie: Art.');
    expect(carryOverNotice([], {})).toBeNull();
  });
});
