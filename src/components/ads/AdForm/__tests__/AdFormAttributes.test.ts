import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Catalog } from '@/types/catalog';
import type { AdCreateInput, AdFormValues } from '@/validation/schemas';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
vi.mock('@/lib/ads/category-attributes-client', () => ({ loadedCatalog: () => catalog, loadCatalog: async () => catalog }));

import { categoryRulesResolver, cleanupAdData } from '../AdForm';

const stored = { category: '195/196', special_attributes: { device_equipment_s: 'x' } };

const form = (special_attributes: Record<string, string>): AdFormValues => ({
  title: 'Wohnung', description: 'Schöne Wohnung mit Balkon', category: '195/196', price: 95, price_type: 'FIXED', type: 'OFFER',
  shipping_type: 'PICKUP', special_attributes, images: [], active: true, republication_interval: 7,
} as unknown as AdFormValues);

// The error the attribute checks put on the form; undefined when the attributes let the form save.
const resolveWith = async (values: AdFormValues, checks: Parameters<typeof categoryRulesResolver>[1]): Promise<unknown> => {
  const result = await categoryRulesResolver({}, checks)(values, undefined, { fields: {}, shouldUseNativeValidation: false } as never);
  return 'errors' in result ? (result.errors as Record<string, unknown>).special_attributes : undefined;
};

describe('AdForm attribute checks of an older ad', () => {
  it('older ad with an orphan attribute and an empty required field: change only the price saves', async () => {
    expect(await resolveWith(form({ device_equipment_s: 'x' }), { requireFields: true, stored })).toBeUndefined();
  });

  it('changing an attribute of that ad asks for the required fields', async () => {
    expect(await resolveWith(form({ device_equipment_s: 'x', qm_d: '65' }), { requireFields: true, stored })).toBeDefined();
  });

  it('saving drops the attributes the category no longer defines', () => {
    const data = { category: '195/196', special_attributes: { qm_d: '65', device_equipment_s: 'x' }, shipping_type: 'PICKUP' } as unknown as AdCreateInput;
    cleanupAdData(data);
    expect(data.special_attributes).toEqual({ qm_d: '65' });
  });

  it('saving writes the value the category fixes when none is stored, and keeps a stored one', () => {
    const data = { category: '130/283/entlaufen', special_attributes: {}, shipping_type: 'PICKUP' } as unknown as AdCreateInput;
    cleanupAdData(data);
    expect(data.special_attributes).toEqual({ art_s: 'entlaufen' });
    const stored = { category: '130/283/entlaufen', special_attributes: { art_s: 'entlaufen' }, shipping_type: 'PICKUP' } as unknown as AdCreateInput;
    cleanupAdData(stored);
    expect(stored.special_attributes).toEqual({ art_s: 'entlaufen' });
  });

  it('an ad of that category is not incomplete for the fixed value', async () => {
    const values = { ...form({}), category: '130/283/entlaufen' } as AdFormValues;
    expect(await resolveWith(values, { requireFields: true, stored: null })).toBeUndefined();
  });
});

describe('AdForm attribute checks of a template', () => {
  it('template without required field saves', async () => {
    expect(await resolveWith(form({}), { requireFields: false, stored: null })).toBeUndefined();
  });

  it('ad created from that template is blocked until filled', async () => {
    expect(await resolveWith(form({}), { requireFields: true, stored: null })).toBeDefined();
    expect(await resolveWith(form({ qm_d: '65', zimmer_d: '2' }), { requireFields: true, stored: null })).toBeUndefined();
  });
});
