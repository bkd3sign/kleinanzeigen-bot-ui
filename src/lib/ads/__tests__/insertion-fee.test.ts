import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import type { Catalog } from '@/types/catalog';
import { getInsertionFee, quotaBucketOf, feeGroupOf, CONSUMER_GOODS_BUCKET, VEHICLE_PARTS_BUCKET } from '../insertion-fee';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;

describe('getInsertionFee', () => {
  it('reads the fee set of a general category (100 new ads, unlimited live, 1,99 €)', () => {
    expect(getInsertionFee(catalog, '161/173')).toEqual({
      clusterName: '', newAdsQuota: 100, liveAdsQuota: -1, price: '1,99 €', source: 'recorded',
    });
  });

  it('reads vehicle and real-estate sets with their own limits', () => {
    const cars = Object.keys(catalog.categories).find((k) => catalog.categories[k].insertion_fee && catalog.insertion_fees?.[catalog.categories[k].insertion_fee!]?.clusterName === 'Autos')!;
    expect(getInsertionFee(catalog, cars)).toMatchObject({ clusterName: 'Autos', newAdsQuota: 2, liveAdsQuota: 2, price: '9,99 €' });
  });

  it('marks a fee an inherited category took from its parent', () => {
    const inherited = Object.keys(catalog.categories).find((k) => catalog.categories[k].insertion_fee_source === 'inherited')!;
    expect(getInsertionFee(catalog, inherited)?.source).toBe('inherited');
  });

  it('never exposes the fee description text', () => {
    const withDescription = Object.entries(catalog.categories).find(([, c]) => c.insertion_fee && catalog.insertion_fees?.[c.insertion_fee]?.description)!;
    const fee = getInsertionFee(catalog, withDescription[0])!;
    expect(fee).not.toBeNull();
    expect(Object.keys(fee).sort()).toEqual(['clusterName', 'liveAdsQuota', 'newAdsQuota', 'price', 'source']);
    expect(JSON.stringify(fee)).not.toContain('Einstellgebühr');
  });

  it('keeps -1 as unlimited and 0 as none free', () => {
    // -1 is Kleinanzeigen's value for „unlimited“ and stays untouched (no conversion to Infinity).
    expect(getInsertionFee(catalog, '161/173')!.liveAdsQuota).toBe(-1);
    const none = Object.keys(catalog.categories).find((k) => catalog.insertion_fees?.[catalog.categories[k].insertion_fee ?? '']?.newAdsQuota === 0)!;
    expect(getInsertionFee(catalog, none)!.newAdsQuota).toBe(0);
  });

  it('is null where no limit is known: unknown id, top level without fee, older catalog without fees', () => {
    expect(getInsertionFee(catalog, 'nope/123')).toBeNull();
    expect(getInsertionFee(catalog, '161')).toBeNull();
    const { insertion_fees: _drop, ...old } = catalog;
    expect(getInsertionFee(old as Catalog, '161/173')).toBeNull();
  });

  it('is null when the entry points at a fee set that is missing', () => {
    const broken = { ...catalog, insertion_fees: {} } as Catalog;
    expect(getInsertionFee(broken, '161/173')).toBeNull();
  });
});

describe('feeGroupOf', () => {
  it('sorts categories into the groups of Kleinanzeigen\'s fee rules', () => {
    expect(feeGroupOf(catalog, '161/173')).toBe('goods');
    expect(feeGroupOf(catalog, '210/216')).toBe('cars');
    expect(feeGroupOf(catalog, '210/305')).toBe('vehicles');
    expect(feeGroupOf(catalog, '210/223/reifen_felgen')).toBe('vehicle-parts');
    expect(feeGroupOf(catalog, '210/306')).toBe('vehicle-parts');
    expect(feeGroupOf(catalog, '195/197/mieten')).toBe('real-estate');
    expect(feeGroupOf(catalog, '195/203')).toBe('real-estate');
  });

  it('keeps Fahrräder, Weiteres Auto, Rad & Boot and Reparaturen with the goods (ruling B)', () => {
    expect(feeGroupOf(catalog, '210/217')).toBe('goods');
    expect(feeGroupOf(catalog, '210/241')).toBe('goods');
    expect(feeGroupOf(catalog, '210/280')).toBe('goods');
  });

  it('is unknown for an unknown id, a top level and a missing category', () => {
    expect(feeGroupOf(catalog, 'nope/123')).toBe('unknown');
    expect(feeGroupOf(catalog, '161')).toBe('unknown');
    expect(feeGroupOf(catalog, '')).toBe('unknown');
  });
});

describe('quotaBucketOf', () => {
  it('maps goods to CONSUMER_GOODS, vehicle parts to VEHICLE_PARTS and everything else to null', () => {
    expect(CONSUMER_GOODS_BUCKET).toBe('CONSUMER_GOODS');
    expect(quotaBucketOf(catalog, '161/173')).toBe('CONSUMER_GOODS');
    expect(quotaBucketOf(catalog, '210/223/reifen_felgen')).toBe(VEHICLE_PARTS_BUCKET);
    expect(quotaBucketOf(catalog, '210/216')).toBeNull();
    expect(quotaBucketOf(catalog, 'nope/123')).toBeNull();
  });
});

describe('catalog file', () => {
  it('links every category fee to a defined fee set', () => {
    for (const entry of Object.values(catalog.categories)) {
      if (entry.insertion_fee) expect(catalog.insertion_fees).toHaveProperty(entry.insertion_fee);
    }
  });
});
