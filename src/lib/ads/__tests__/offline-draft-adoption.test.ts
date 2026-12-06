import { describe, it, expect } from 'vitest';
import { adCreateSchema } from '@/validation/schemas';
import { withoutGoneAttributes } from '../attribute-checks';
import { catalogIssues } from '../catalog-check';
import { adDataFromDraftFields, draftFieldsFromForm, offlineDraftFieldsSchema } from '../offline-draft-fields';
import type { Catalog } from '@/types/catalog';

const catalog = {
  meta: {},
  shared_attributes: {},
  categories: {
    '210/217/damen': {
      category_name: 'Damenräder', group: '', depth: 3, shared: [],
      attributes: [{ attribute_key: 'art_s', type: 'select', required: false, text: 'Art', options: [{ value: 'city', text: 'Citybike' }, { value: 'trek', text: 'Trekkingrad' }] }],
    },
  },
} as unknown as Catalog;

const form = {
  type: 'OFFER' as const, title: 'Damenrad 28 Zoll Citybike', description: 'Gepflegt, wenig gefahren, Abholung möglich.', price: 120, price_type: 'FIXED' as const,
  category: '210/217/damen', special_attributes: { art_s: 'city' }, shipping_type: 'SHIPPING' as const, shipping_options: ['DHL_5'],
  contact_zipcode: '10115', contact_location: 'Berlin', contact_name: 'Max', republication_interval: 10,
};

describe('adopting an offline draft: the prefill is a valid ad', () => {
  it('a complete draft prefills a form that passes the ad schema untouched', () => {
    const stored = offlineDraftFieldsSchema.parse(draftFieldsFromForm(form));
    const result = adCreateSchema.safeParse(adDataFromDraftFields(stored));
    expect(result.success).toBe(true);
    expect(result.success && result.data).toMatchObject({
      type: 'OFFER', category: '210/217/damen', special_attributes: { art_s: 'city' }, shipping_options: ['DHL_5'],
      contact_zipcode: '10115', contact_location: 'Berlin', contact_name: 'Max', republication_interval: 10,
    });
  });

  it('an attribute the catalog no longer has is announced and dropped with the user\'s save, the rest stays', () => {
    const stored = offlineDraftFieldsSchema.parse(draftFieldsFromForm({ ...form, special_attributes: { art_s: 'city', farbe_s: 'rot' } }));
    const adData = adDataFromDraftFields(stored);
    expect(catalogIssues({ category: adData.category, special_attributes: adData.special_attributes as Record<string, string> }, catalog, { template: true }))
      .toEqual([expect.objectContaining({ kind: 'attribute-gone', key: 'farbe_s' })]);
    expect(withoutGoneAttributes(adData as never, catalog)).toEqual({ art_s: 'city' });
  });

  it('a category that is gone is announced, the draft text and shipping stay', () => {
    const stored = offlineDraftFieldsSchema.parse(draftFieldsFromForm({ ...form, category: '999/1/weg' }));
    const adData = adDataFromDraftFields(stored);
    expect(catalogIssues({ category: adData.category }, catalog, { template: true })).toEqual([expect.objectContaining({ kind: 'category-missing' })]);
    expect(adData).toMatchObject({ title: form.title, shipping_type: 'SHIPPING', shipping_options: ['DHL_5'] });
  });

  it('a draft with no category and no price prefills a form that asks for them (no price key, never a silent 0)', () => {
    const stored = offlineDraftFieldsSchema.parse(draftFieldsFromForm({ title: 'Damenrad 28 Zoll Citybike', description: 'Gepflegt, wenig gefahren.', price_type: 'FIXED', shipping_type: 'PICKUP' }));
    const adData = adDataFromDraftFields(stored);
    expect(adData).not.toHaveProperty('price');
    expect(adData).not.toHaveProperty('category');
    const result = adCreateSchema.safeParse(adData);
    expect(result.success).toBe(false);
    expect(!result.success && result.error.issues.map((i) => i.path[0])).toContain('category');
    expect(adCreateSchema.safeParse({ ...adData, category: '210/217/damen' }).success).toBe(false); // now the price is what is missing
  });
});
