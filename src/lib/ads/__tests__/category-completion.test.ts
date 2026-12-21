import { describe, it, expect } from 'vitest';
import { completeAdCategory, completeCategoryPath } from '../category-completion';
import type { Catalog } from '@/types/catalog';

const catalog = {
  categories: {
    '161/405': { category_name: 'Elektronik > Wearables', group: 'Elektronik', depth: 2, attributes: [], shared: ['wearables.typ_s', 'wearables.marke_s'] },
    '161/405/smartwatches': { category_name: 'Elektronik > Wearables > Smartwatches', group: 'Elektronik', depth: 3, attributes: [], shared: [] },
    '161/409': { category_name: 'Elektronik > Smartphone Zubehör', group: 'Elektronik', depth: 2, attributes: [], shared: ['smartphone_zubehoer.typ_s', 'smartphone_zubehoer.brand_s'] },
    '161/409/huelle_case': { category_name: 'Elektronik > Smartphone Zubehör > Hülle', group: 'Elektronik', depth: 3, attributes: [], shared: [] },
    '161/409/sonstige': { category_name: 'Elektronik > Smartphone Zubehör > Sonstige', group: 'Elektronik', depth: 3, attributes: [], shared: [] },
  },
  shared_attributes: {
    'wearables.typ_s': { required: true },
    'wearables.marke_s': { required: true },
    'smartphone_zubehoer.typ_s': { required: true },
    'smartphone_zubehoer.brand_s': { required: true },
  },
} as unknown as Catalog;

describe('completeCategoryPath', () => {
  it('appends the picker value of a parent category', () => {
    expect(completeCategoryPath('161/405', { typ_s: 'smartwatches' }, catalog)).toBe('161/405/smartwatches');
    expect(completeCategoryPath('161/409', { typ_s: 'huelle_case', brand_s: 'x' }, catalog)).toBe('161/409/huelle_case');
  });

  it('leaves an unknown value, a missing value and a complete path unchanged', () => {
    expect(completeCategoryPath('161/405', { typ_s: 'fitness_tracker' }, catalog)).toBe('161/405');
    expect(completeCategoryPath('161/405', {}, catalog)).toBe('161/405');
    expect(completeCategoryPath('161/405/smartwatches', { typ_s: 'smartwatches' }, catalog)).toBe('161/405/smartwatches');
    expect(completeCategoryPath('999/1', { typ_s: 'smartwatches' }, catalog)).toBe('999/1');
    expect(completeCategoryPath('161/405', { typ_s: 'smartwatches' }, null)).toBe('161/405');
  });

  it('never takes the path segment from a brand field', () => {
    expect(completeCategoryPath('161/409', { brand_s: 'sonstige' }, catalog)).toBe('161/409');
    expect(completeCategoryPath('161/405', { marke_s: 'smartwatches' }, catalog)).toBe('161/405');
  });
});

describe('completeAdCategory', () => {
  it('rewrites the ad in place and reports the change', () => {
    const ad: Record<string, unknown> = { category: '161/405', special_attributes: { typ_s: 'smartwatches' } };
    expect(completeAdCategory(ad, catalog)).toBe(true);
    expect(ad.category).toBe('161/405/smartwatches');
    expect(completeAdCategory(ad, catalog)).toBe(false);
  });

  it('ignores an ad without attributes', () => {
    const ad: Record<string, unknown> = { category: '161/405' };
    expect(completeAdCategory(ad, catalog)).toBe(false);
    expect(ad.category).toBe('161/405');
  });
});
