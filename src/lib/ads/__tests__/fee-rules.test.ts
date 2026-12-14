import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import type { Catalog } from '@/types/catalog';
import { ruleFeeNotice, extendFeeOf } from '../fee-rules';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const none = { live: 0, recent: 0 };
const goods = { used: 51, limit: 100, price: '1,99 €', label: 'Waren & Fahrzeugzubehör' };

describe('ruleFeeNotice', () => {
  it('cars from 30.000 € always cost, below they are free', () => {
    expect(ruleFeeNotice(catalog, { category: '210/216', price: 29_999 }, none, goods)).toBeNull();
    expect(ruleFeeNotice(catalog, { category: '210/216', price: 30_000 }, none, goods)).toMatchObject({
      reason: 'price', price: '9,99 €', source: 'help', approximate: false,
    });
  });

  it('other vehicles cost from 45.000 €', () => {
    expect(ruleFeeNotice(catalog, { category: '210/305', price: 44_999 }, none, goods)).toBeNull();
    const notice = ruleFeeNotice(catalog, { category: '210/305', price: 45_000 }, none, goods);
    expect(notice?.reason).toBe('price');
    expect(notice?.text).toContain('45.000 €');
  });

  it('cars beyond the free live count cost (estimate from the local list)', () => {
    expect(ruleFeeNotice(catalog, { category: '210/216', price: 5000 }, { live: 1, recent: 1 }, goods)).toBeNull();
    expect(ruleFeeNotice(catalog, { category: '210/216', price: 5000 }, { live: 2, recent: 0 }, goods)).toMatchObject({
      reason: 'live-limit', approximate: true,
    });
  });

  it('vehicles beyond the free new ads in 30 days cost', () => {
    expect(ruleFeeNotice(catalog, { category: '210/305', price: 1000 }, { live: 9, recent: 5 }, goods)?.reason).toBe('new-limit');
  });

  it('a garage costs once one is online', () => {
    expect(ruleFeeNotice(catalog, { category: '195/197/mieten', price: 50 }, none, goods)).toBeNull();
    expect(ruleFeeNotice(catalog, { category: '195/197/mieten', price: 50 }, { live: 1, recent: 0 }, goods)).toMatchObject({
      reason: 'live-limit', price: '19,99 €',
    });
  });

  it('goods cost only when the synced quota is full', () => {
    expect(ruleFeeNotice(catalog, { category: '161/173', price: 10 }, none, goods)).toBeNull();
    expect(ruleFeeNotice(catalog, { category: '161/173', price: 10 }, none, null)).toBeNull();
    expect(ruleFeeNotice(catalog, { category: '161/173', price: 10 }, none, { ...goods, used: 100 })).toEqual({
      reason: 'quota-full', price: '1,99 €', source: 'catalog', approximate: false,
      text: 'Dein kostenloses Kontingent ist voll (100 von 100 neuen Anzeigen in 30 Tagen, Waren & Fahrzeugzubehör): Diese Anzeige kostet 1,99 €.',
    });
  });

  it('vehicle parts share the goods quota: a notice only when it is full', () => {
    expect(ruleFeeNotice(catalog, { category: '210/223/reifen_felgen', price: 99_999 }, { live: 99, recent: 99 }, goods)).toBeNull();
    expect(ruleFeeNotice(catalog, { category: '210/223/reifen_felgen', price: 10 }, none, { ...goods, used: 100 })?.reason).toBe('quota-full');
  });

  it('unknown and missing categories never get a notice', () => {
    expect(ruleFeeNotice(catalog, { category: 'nope/1', price: 99_999 }, none, { ...goods, used: 100 })).toBeNull();
    expect(ruleFeeNotice(catalog, { category: null }, none, goods)).toBeNull();
  });
});

describe('extendFeeOf', () => {
  it('names the extension fee of commercial real estate and garages only', () => {
    expect(extendFeeOf(catalog, '195/197/mieten')).toBe('19,99 €');
    expect(extendFeeOf(catalog, '195/203')).toBeNull();
    expect(extendFeeOf(catalog, '210/216')).toBeNull();
    expect(extendFeeOf(catalog, undefined)).toBeNull();
  });
});
