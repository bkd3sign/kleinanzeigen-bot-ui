import { describe, it, expect } from 'vitest';
import { adDataFromDraftFields, draftFieldsFromForm, offlineDraftFieldsSchema } from '../offline-draft-fields';

const FULL = {
  type: 'OFFER' as const,
  title: '  Fahrrad Herren  ',
  description: ' Gut erhalten ',
  price: 80,
  price_type: 'FIXED' as const,
  category: '210/217/damen',
  special_attributes: { condition_s: 'ok', farbe_s: '', gang_i: 21 },
  shipping_type: 'SHIPPING' as const,
  shipping_options: ['DHL_5', 'Hermes_M'],
  sell_directly: true,
  republication_interval: 14,
  auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE' as const, amount: 5, min_price: Number.NaN, delay_reposts: 1, delay_days: 0, on_update: false },
  contact_name: ' Max ',
  contact_zipcode: '10115',
  contact_location: 'Berlin',
  contact_street: 'Hauptstraße 1',
  contact_phone: '0301234',
  description_prefix: 'Hallo!',
  description_suffix: 'Gruß',
};

describe('draftFieldsFromForm', () => {
  it('maps every form field of an offer and trims the text', () => {
    const fields = draftFieldsFromForm(FULL);
    expect(fields).toEqual({
      type: 'OFFER',
      title: 'Fahrrad Herren',
      description: 'Gut erhalten',
      price: 80,
      priceType: 'FIXED',
      category: '210/217/damen',
      special_attributes: { condition_s: 'ok', gang_i: '21' }, // empty values dropped, numbers as text
      shipping_type: 'SHIPPING',
      shipping_options: ['DHL_5', 'Hermes_M'],
      sell_directly: true,
      republication_interval: 14,
      auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 5, min_price: null, delay_reposts: 1, delay_days: 0, on_update: false },
      contact_name: 'Max',
      contact_zipcode: '10115',
      contact_location: 'Berlin',
      contact_street: 'Hauptstraße 1',
      contact_phone: '0301234',
      description_prefix: 'Hallo!',
      description_suffix: 'Gruß',
    });
    expect(offlineDraftFieldsSchema.safeParse(fields).success).toBe(true);
  });

  it('an empty form yields only the always-stored fields (config defaults stay untouched on adoption)', () => {
    expect(draftFieldsFromForm({})).toEqual({ type: 'OFFER', title: '', description: '', price: null, priceType: 'NEGOTIABLE' });
    expect(draftFieldsFromForm({ price: Number.NaN, special_attributes: {}, shipping_options: [], contact_name: '  ', description_prefix: '' })).toEqual({
      type: 'OFFER', title: '', description: '', price: null, priceType: 'NEGOTIABLE',
    });
  });

  it('prices: rounded to whole euros, none for give-away and price-less types, never negative or above the limit', () => {
    expect(draftFieldsFromForm({ price: 12.5 }).price).toBe(13);
    expect(draftFieldsFromForm({ price: '45' as unknown as number }).price).toBe(45);
    expect(draftFieldsFromForm({ price: -3 }).price).toBe(0);
    expect(draftFieldsFromForm({ price: 1e12 }).price).toBe(99_999_999);
    expect(draftFieldsFromForm({ price: 0 }).price).toBe(0);
    expect(draftFieldsFromForm({ price: 50, price_type: 'GIVE_AWAY' })).toMatchObject({ price: null, priceType: 'GIVE_AWAY' });
    expect(draftFieldsFromForm({ price: 50, price_type: 'NOT_APPLICABLE' })).toMatchObject({ price: null, priceType: 'NOT_APPLICABLE' });
    expect(draftFieldsFromForm({ price: '' as unknown as number }).price).toBeNull();
  });

  it('package options and direct buy only exist for an offer that ships', () => {
    const base = { shipping_options: ['DHL_5'], sell_directly: true };
    expect(draftFieldsFromForm({ ...base, shipping_type: 'PICKUP' })).toMatchObject({ shipping_type: 'PICKUP' });
    expect(draftFieldsFromForm({ ...base, shipping_type: 'PICKUP' })).not.toHaveProperty('shipping_options');
    expect(draftFieldsFromForm({ ...base, shipping_type: 'PICKUP' })).not.toHaveProperty('sell_directly');
    expect(draftFieldsFromForm({ ...base, shipping_type: 'SHIPPING', type: 'WANTED' })).toMatchObject({ type: 'WANTED', shipping_type: 'SHIPPING' });
    expect(draftFieldsFromForm({ ...base, shipping_type: 'SHIPPING', type: 'WANTED' })).not.toHaveProperty('shipping_options');
  });

  it('a disabled price reduction and an unset interval are not stored', () => {
    const fields = draftFieldsFromForm({ auto_price_reduction: { enabled: false, strategy: 'FIXED', amount: 5 }, republication_interval: Number.NaN });
    expect(fields).not.toHaveProperty('auto_price_reduction');
    expect(fields).not.toHaveProperty('republication_interval');
  });
});

describe('offlineDraftFieldsSchema', () => {
  const valid = { title: 'x', description: '', price: null, priceType: 'NEGOTIABLE' as const };

  it('accepts the minimal draft of the old title/price/description form', () => {
    expect(offlineDraftFieldsSchema.safeParse(valid).success).toBe(true);
  });

  it('refuses wrong types and values outside the enums', () => {
    for (const bad of [
      { ...valid, priceType: 'WHATEVER' },
      { ...valid, type: 'SELL' },
      { ...valid, shipping_type: 'DHL_5' },
      { ...valid, price: 1.5 },
      { ...valid, special_attributes: { a: 1 } },
      { ...valid, shipping_options: 'DHL_5' },
      { ...valid, republication_interval: 0 },
      { ...valid, auto_price_reduction: { enabled: 'yes' } },
      { ...valid, contact_name: 'x'.repeat(201) },
    ]) expect(offlineDraftFieldsSchema.safeParse(bad).success).toBe(false);
  });

  it('refuses more than 50 attributes', () => {
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, 'v']));
    expect(offlineDraftFieldsSchema.safeParse({ ...valid, special_attributes: many }).success).toBe(false);
  });

  it('drops unknown fields instead of storing them', () => {
    const parsed = offlineDraftFieldsSchema.parse({ ...valid, evil: '<script>', images: ['../x'] });
    expect(parsed).not.toHaveProperty('evil');
    expect(parsed).not.toHaveProperty('images');
  });
});

describe('adDataFromDraftFields', () => {
  it('carries every stored field into the form prefill', () => {
    const stored = offlineDraftFieldsSchema.parse(draftFieldsFromForm(FULL));
    expect(adDataFromDraftFields(stored)).toEqual({
      type: 'OFFER',
      title: 'Fahrrad Herren',
      description: 'Gut erhalten',
      price: 80,
      price_type: 'FIXED',
      category: '210/217/damen',
      special_attributes: { condition_s: 'ok', gang_i: '21' },
      shipping_type: 'SHIPPING',
      shipping_options: ['DHL_5', 'Hermes_M'],
      sell_directly: true,
      republication_interval: 14,
      auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 5, min_price: null, delay_reposts: 1, delay_days: 0, on_update: false },
      contact_name: 'Max',
      contact_zipcode: '10115',
      contact_location: 'Berlin',
      contact_street: 'Hauptstraße 1',
      contact_phone: '0301234',
      description_prefix: 'Hallo!',
      description_suffix: 'Gruß',
    });
  });

  it('an old draft (title, price, description only) prefills exactly those', () => {
    expect(adDataFromDraftFields({ title: 'Fahrrad', description: 'Gut', price: 80, priceType: 'NEGOTIABLE' })).toEqual({
      title: 'Fahrrad', description: 'Gut', price: 80, price_type: 'NEGOTIABLE',
    });
  });

  it('no price: the key is absent so the form asks for it instead of reading 0', () => {
    expect(adDataFromDraftFields({ title: 'x', description: '', price: null, priceType: 'FIXED' })).not.toHaveProperty('price');
    expect(adDataFromDraftFields({ title: 'x', description: '', price: 0, priceType: 'FIXED' })).toHaveProperty('price', 0);
  });
});
