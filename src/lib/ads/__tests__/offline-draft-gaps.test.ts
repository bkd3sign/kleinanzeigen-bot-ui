import { describe, it, expect } from 'vitest';
import { publishGaps } from '../offline-draft-gaps';
import type { Catalog } from '@/types/catalog';

const catalog = {
  meta: {},
  shared_attributes: {},
  category_rules: { noPrice: { priceConfig: { enabled: false, label: 'Preis', priceTypeOptions: [], readonly: false }, adTypeMap: [], adTypeOfferOnly: false, shippable: true, eligibleForBuyNow: false, packageSize: null } },
  categories: {
    '210/217/damen': {
      category_name: 'Damenräder', group: '', depth: 3, shared: [],
      attributes: [{ attribute_key: 'art_s', type: 'select', required: true, text: 'Art', options: [{ value: 'city', text: 'Citybike' }, { value: 'trek', text: 'Trekkingrad' }] }],
    },
    '1/free': { category_name: 'Verschenken', group: '', depth: 2, attributes: [], rules: 'noPrice' },
  },
} as unknown as Catalog;

const ok = {
  type: 'OFFER' as const, title: 'Fahrrad Herren 28 Zoll', description: 'Gut erhalten, wenig gefahren.', price: 80, price_type: 'FIXED' as const,
  category: '210/217/damen', special_attributes: { art_s: 'city' }, shipping_type: 'PICKUP' as const,
};

describe('publishGaps', () => {
  it('lists nothing for a complete ad', () => {
    expect(publishGaps(ok, catalog)).toEqual([]);
  });

  it('names what an empty form still needs, in the ad form\'s own words', () => {
    const gaps = publishGaps({ type: 'OFFER', price_type: 'NEGOTIABLE', shipping_type: 'SHIPPING' }, null);
    expect(gaps).toEqual(expect.arrayContaining([
      expect.stringContaining('Titel'),
      expect.stringContaining('Beschreibung'),
      expect.stringContaining('Kategorie'),
      expect.stringContaining('Preis'),
      expect.stringContaining('Versandoption'),
    ]));
  });

  it('asks for the required attribute of the chosen category', () => {
    expect(publishGaps({ ...ok, special_attributes: {} }, catalog).join(' ')).toContain('Art');
  });

  it('a package size is not asked for a pickup ad or a wanted ad', () => {
    expect(publishGaps({ ...ok, shipping_type: 'SHIPPING', type: 'WANTED' }, catalog)).toEqual([]);
    expect(publishGaps({ ...ok, shipping_type: 'SHIPPING' }, catalog).join(' ')).toContain('Versandoption');
  });

  it('works without the catalog: only the schema counts, never a crash', () => {
    expect(publishGaps({ ...ok, special_attributes: {} }, null)).toEqual([]);
  });

  it('names the empty step and floor of an active price reduction by their field names', () => {
    const gaps = publishGaps({ ...ok, auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: null, min_price: null } }, catalog);
    expect(gaps).toEqual([
      'Betrag ist erforderlich, wenn die Preisreduktion aktiv ist',
      'Mindestpreis ist erforderlich, wenn die Preisreduktion aktiv ist',
    ]);
  });
});
