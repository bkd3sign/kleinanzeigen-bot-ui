import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Catalog, CatalogIssue } from '@/types/catalog';
import { attributeNotices, catalogIssues, categoryNotice, isCategoryId, isIncomplete, isOutdated, issueReason } from '../catalog-check';
import { dropGoneAttributes, droppedAttributesNote, requiredMissing, withoutGoneAttributes } from '../attribute-checks';
import { resolveAttributes } from '../category-attributes';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const kinds = (issues: CatalogIssue[]) => issues.map((i) => i.kind);

describe('isCategoryId', () => {
  it('accepts IDs and rejects names the bot resolves itself', () => {
    expect(isCategoryId('210/216/bmw/3er')).toBe(true);
    expect(isCategoryId('210/216/nissan/qashqai+2')).toBe(true);
    expect(isCategoryId('161')).toBe(true);
    expect(isCategoryId('Autos')).toBe(false);
    expect(isCategoryId('Elektronik > TV')).toBe(false);
    expect(isCategoryId('')).toBe(false);
  });
});

describe('catalogIssues', () => {
  it('unknown category', () => {
    expect(catalogIssues({ category: '999/999', special_attributes: { art_s: 'x' } }, catalog)).toEqual([{ kind: 'category-missing' }]);
  });

  it('category needs one more level', () => {
    const issues = catalogIssues({ category: '210/216', special_attributes: {} }, catalog);
    expect(issues[0]).toEqual({ kind: 'category-not-leaf' });
  });

  it('a category that needs one more level still reports its gone attributes, so a save never drops one silently', () => {
    const ad = { category: '161/279', special_attributes: { art_s: 'nintendo', device_equipment_s: 'x' } };
    const issues = catalogIssues(ad, catalog);
    expect(kinds(issues)).toEqual(expect.arrayContaining(['category-not-leaf', 'attribute-gone']));
    expect(Object.keys(withoutGoneAttributes(ad, catalog) ?? {})).toEqual(['art_s']);
  });

  it('everything a save drops has a notice (the former hidden keys are ordinary attributes now)', () => {
    const ad = { category: '161/278', special_attributes: { condition_s: 'new', device_equipment_s: 'x', guarantee_b: 'true' } };
    const flagged = catalogIssues(ad, catalog).filter((i) => i.kind === 'attribute-gone').map((i) => i.key);
    const kept = Object.keys(withoutGoneAttributes(ad, catalog) ?? {});
    expect(flagged).toEqual(['device_equipment_s', 'guarantee_b']);
    expect(kept).toEqual(['condition_s']);
  });

  it('a category name is never judged (the bot resolves names itself)', () => {
    expect(catalogIssues({ category: 'Handy_Apple', special_attributes: {} }, catalog)).toEqual([]);
    expect(catalogIssues({ category: 'Meine Kategorie', special_attributes: {} }, catalog)).toEqual([]);
  });

describe('shipping in a category without Versand', () => {
  const ad = { category: '210/280', special_attributes: {}, shipping_type: 'SHIPPING' };

  it('flags Versand in a category that has none, with the text of the form notice', () => {
    const issues = catalogIssues(ad, catalog);
    expect(issues).toEqual([expect.objectContaining({ kind: 'shipping-not-offered' })]);
    expect(issueReason(issues[0])).toBe('In dieser Kategorie gibt es bei Kleinanzeigen keinen Versand. Beim Speichern wird die Versandart (Versand) entfernt.');
  });

  it('flags stored package options too', () => {
    expect(kinds(catalogIssues({ ...ad, shipping_type: 'PICKUP', shipping_options: ['DHL_2'] }, catalog))).toEqual(['shipping-not-offered']);
  });

  it('NOT_APPLICABLE and a plain pickup are fine', () => {
    expect(catalogIssues({ ...ad, shipping_type: 'NOT_APPLICABLE' }, catalog)).toEqual([]);
    expect(catalogIssues({ ...ad, shipping_type: 'PICKUP' }, catalog)).toEqual([]);
  });

  it('a category with Versand is fine', () => {
    expect(kinds(catalogIssues({ category: '161/173/apple', special_attributes: {}, shipping_type: 'SHIPPING' }, catalog))).not.toContain('shipping-not-offered');
  });

  it('a template is not judged', () => {
    expect(catalogIssues(ad, catalog, { template: true })).toEqual([]);
  });

  it('makes the ad incomplete, not outdated; outdated wins', () => {
    const issues = catalogIssues(ad, catalog);
    expect(isOutdated({ catalog_issues: issues })).toBe(false);
    expect(isIncomplete({ catalog_issues: issues })).toBe(true);
    expect(isIncomplete({ catalog_issues: [...issues, { kind: 'category-missing' }] })).toBe(false);
  });
});

  it('every key of the real catalog is judged, also ids with spaces or plus signs', () => {
    const odd = ['210/216/mitsubishi/electric vehicle', '210/216/nissan/qashqai+2'];
    for (const id of odd) expect(catalog.categories[id], id).toBeDefined();
    for (const [id, entry] of Object.entries(catalog.categories)) {
      if (resolveAttributes(entry, catalog.shared_attributes, id).length === 0) continue; // free-form: every key allowed
      const issues = catalogIssues({ category: id, special_attributes: { zz_gone_s: 'x' } }, catalog);
      expect(issues.some((i) => i.kind === 'attribute-gone'), id).toBe(true);
    }
  });

  it('an id with a space or plus sign gets its notice and its status', () => {
    for (const id of ['210/216/mitsubishi/electric vehicle', '210/216/nissan/qashqai+2']) {
      const issues = catalogIssues({ category: id, special_attributes: { zz_gone_s: 'x' } }, catalog);
      expect(isOutdated({ catalog_issues: issues }), id).toBe(true);
    }
  });

  it('an ad without a category has nothing to compare', () => {
    expect(catalogIssues({ category: '', special_attributes: { a: 'b' } }, catalog)).toEqual([]);
    expect(catalogIssues({}, catalog)).toEqual([]);
  });

  it('attribute gone', () => {
    const issues = catalogIssues({ category: '161/173/apple', special_attributes: { device_equipment_s: 'x', art_s: 'apple' } }, catalog);
    expect(issues.find((i) => i.kind === 'attribute-gone')).toMatchObject({ kind: 'attribute-gone', key: 'device_equipment_s' });
  });

  it('value gone', () => {
    const issues = catalogIssues({ category: '161/278', special_attributes: { condition_s: 'broken' } }, catalog);
    expect(issues).toContainEqual(expect.objectContaining({ kind: 'value-gone', key: 'condition_s', value: 'broken' }));
  });

  it('a brand stored as its option value is no gone value', () => {
    const issues = catalogIssues({ category: '210/216/bmw/3er', special_attributes: { marke_s: 'bmw', model_s: '3er' } }, catalog);
    expect(issues.filter((i) => i.kind === 'value-gone')).toEqual([]);
  });

  it('a known category without defined attributes has none: every stored key is gone', () => {
    const empty = { ...catalog, categories: { '1/x': { category_name: 'X', group: 'x', depth: 1, attributes: [] } } };
    expect(catalogIssues({ category: '1/x', special_attributes: { anything: 'goes' } }, empty).filter((i) => i.kind === 'attribute-gone'))
      .toEqual([{ kind: 'attribute-gone', key: 'anything', label: 'Anything' }]);
    expect(withoutGoneAttributes({ category: '1/x', special_attributes: { anything: 'goes' } }, empty)).toEqual({});
  });

  it('car ad without schaden_s is Unvollständig', () => {
    const issues = catalogIssues({ category: '210/216/bmw/3er', special_attributes: { marke_s: 'bmw', model_s: '3er' } }, catalog);
    expect(issues).toContainEqual(expect.objectContaining({ kind: 'required-missing', key: 'schaden_s' }));
    expect(isIncomplete({ catalog_issues: issues })).toBe(true);
    expect(isOutdated({ catalog_issues: issues })).toBe(false);
  });

  it('an ad without the value its category fixes is not Unvollständig for it', () => {
    const issues = catalogIssues({ category: '130/283/entlaufen', special_attributes: {} }, catalog);
    expect(issues).toEqual([]);
    expect(isIncomplete({ catalog_issues: issues })).toBe(false);
  });

  it('versand_s never counts as missing', () => {
    const ad = { category: '161/278', special_attributes: {} };
    expect(requiredMissing(ad, catalog).map((a) => a.key)).toContain('notebooks.versand_s');
    expect(catalogIssues(ad, catalog).filter((i) => i.key === 'versand_s')).toEqual([]);
  });

  it('outdated wins over incomplete', () => {
    const issues = catalogIssues({ category: '210/216/bmw/3er', special_attributes: { gone_s: 'x' } }, catalog);
    expect(kinds(issues)).toEqual(expect.arrayContaining(['attribute-gone', 'required-missing']));
    expect(isOutdated({ catalog_issues: issues })).toBe(true);
    expect(isIncomplete({ catalog_issues: issues })).toBe(false);
  });

  it('template is never incomplete', () => {
    const ad = { category: '210/216/bmw/3er', special_attributes: {} };
    expect(kinds(catalogIssues(ad, catalog))).toContain('required-missing');
    expect(catalogIssues(ad, catalog, { template: true })).toEqual([]);
    expect(catalogIssues({ category: '999/999' }, catalog, { template: true })).toEqual([{ kind: 'category-missing' }]);
  });
});

describe('notices', () => {
  it('words the category, field and value notices of the form', () => {
    expect(categoryNotice([{ kind: 'category-missing' }])).toBe('Diese Kategorie gibt es bei Kleinanzeigen nicht mehr. Bitte neu wählen.');
    expect(categoryNotice([{ kind: 'value-gone', key: 'a', value: 'b' }])).toBeNull();
    const { gone, values } = attributeNotices([
      { kind: 'attribute-gone', key: 'device_equipment_s', label: 'Zubehör' },
      { kind: 'value-gone', key: 'condition_s', value: 'broken' },
    ]);
    expect(gone).toEqual(['‚Zubehör‘ gibt es in dieser Kategorie nicht mehr und wird beim Speichern entfernt.']);
    expect(values).toEqual({ condition_s: '‚broken‘ wird nicht mehr angeboten.' });
  });

  it('words the reasons of the run dialog', () => {
    expect(issueReason({ kind: 'category-missing' })).toBe('Kategorie gibt es nicht mehr – bitte neu wählen');
    expect(issueReason({ kind: 'attribute-gone', label: 'Zubehör' })).toBe('Feld ‚Zubehör‘ gibt es nicht mehr');
    expect(issueReason({ kind: 'value-gone', value: 'broken' })).toBe('Wert ‚broken‘ wird nicht mehr angeboten');
    expect(issueReason({ kind: 'required-missing', label: 'Schaden' })).toBe('Pflichtfeld ‚Schaden‘ fehlt');
  });
});

describe('dropGoneAttributes', () => {
  it('keeps matching attributes and counts the removed ones', () => {
    const ad = { category: '161/278', special_attributes: { condition_s: 'new', device_equipment_s: 'x', guarantee_b: 'true' } };
    const { attributes, dropped } = dropGoneAttributes(ad, catalog);
    expect(Object.keys(attributes ?? {})).toEqual(['condition_s']);
    expect(dropped).toBe(2);
  });

  it('drops nothing when every attribute fits', () => {
    const { dropped } = dropGoneAttributes({ category: '161/278', special_attributes: { condition_s: 'new' } }, catalog);
    expect(dropped).toBe(0);
  });

  it('words the hint in singular and plural, empty without a removal', () => {
    expect(droppedAttributesNote(0)).toBe('');
    expect(droppedAttributesNote(1)).toBe('1 Merkmal passt nicht zur neuen Kategorie und wurde entfernt.');
    expect(droppedAttributesNote(3)).toBe('3 Merkmale passen nicht zur neuen Kategorie und wurden entfernt.');
  });
});
