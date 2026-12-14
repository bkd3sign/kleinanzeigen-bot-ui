import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import type { Catalog } from '@/types/catalog';
import type { StatsQuota } from '@/types/stats';
import { getInsertionFee } from '../insertion-fee';
import {
  bucketLabel, bucketRowText, buildQuotaView, consumerGoodsLimit, countsAgainstQuota, dialogKind, forecastPublish, generalUsage, partialFilesOf, partsText,
  bucketFigureText, quotaForCategory, quotaPercent, quotaStage, selectedFirstOrder, sortByOrder, VEHICLES_NOTE,
} from '../quota-view';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const GENERAL = '161/173';
const CARS = Object.keys(catalog.categories).find((k) => getInsertionFee(catalog, k)?.clusterName === 'Autos')!;
const PARTS = '210/223/reifen_felgen';

const quota = (consumer: number, extra: Array<{ bucket: string; newAds: number }> = []): StatsQuota => ({
  fetched_at: '2026-11-26T10:00:00.000Z',
  buckets: [{ bucket: 'CONSUMER_GOODS', newAds: consumer, liveAds: null }, ...extra.map((b) => ({ ...b, liveAds: null }))],
});

describe('quotaStage', () => {
  it.each([
    [0, 'ok'], [79, 'ok'], [80, 'hint'], [89, 'hint'], [90, 'warn'], [99, 'warn'], [100, 'full'], [103, 'full'],
  ])('%i of 100 is %s', (used, stage) => {
    expect(quotaStage(used, 100)).toBe(stage);
  });

  it('works for other limits with integer maths (9 of 10 is already 90 %)', () => {
    expect(quotaStage(8, 10)).toBe('hint');
    expect(quotaStage(9, 10)).toBe('warn');
    expect(quotaStage(10, 10)).toBe('full');
  });

  it('treats a limit of 0 as full', () => {
    expect(quotaStage(0, 0)).toBe('full');
  });
});

describe('quotaPercent', () => {
  it('floors and caps at 100', () => {
    expect(quotaPercent(83, 100)).toBe(83);
    expect(quotaPercent(1, 3)).toBe(33);
    expect(quotaPercent(120, 100)).toBe(100);
  });
});

describe('bucketLabel', () => {
  it('names the known buckets and makes an unknown one readable', () => {
    expect(bucketLabel('CONSUMER_GOODS')).toBe('Waren');
    expect(bucketLabel('VEHICLE_PARTS')).toBe('Fahrzeugzubehör');
    expect(bucketLabel('SERVICES')).toBe('Dienstleistungen');
    expect(bucketLabel('JOBS')).toBe('Jobs');
    expect(bucketLabel('CARS')).toBe('Autos');
    expect(bucketLabel('MOTORS')).toBe('Fahrzeuge');
    expect(bucketLabel('MOTORS_PLUS_CARS')).toBe('Fahrzeuge');
    expect(bucketLabel('REAL_ESTATE')).toBe('Immobilien');
    expect(bucketLabel('REAL_ESTATE_HOUSES')).toBe('Real estate houses');
  });
});

describe('consumerGoodsLimit', () => {
  it('is the general fee set of the catalog (100, 1,99 €)', () => {
    expect(consumerGoodsLimit(catalog)).toEqual({ limit: 100, price: '1,99 €' });
  });

  it('is null for a catalog without fees', () => {
    const { insertion_fees: _drop, ...old } = catalog;
    expect(consumerGoodsLimit(old as Catalog)).toBeNull();
  });
});

describe('buildQuotaView', () => {
  it('shows nothing without quota data: no quota, no buckets', () => {
    expect(buildQuotaView(undefined, catalog)).toBeNull();
    expect(buildQuotaView({ buckets: [], fetched_at: '2026-11-26T10:00:00.000Z' }, catalog)).toBeNull();
  });

  // Kleinanzeigen asked for payment at CONSUMER_GOODS 96 + VEHICLE_PARTS 4: the general buckets fill one limit.
  it('sums the general buckets against 100 and keeps every other bucket a plain count that never stops', () => {
    const view = buildQuotaView(quota(48, [{ bucket: 'VEHICLE_PARTS', newAds: 3 }, { bucket: 'AUTOS_X', newAds: 150 }]), catalog)!;
    expect(view.limited).toMatchObject({
      bucket: 'GENERAL', label: 'Waren & Fahrzeugzubehör', used: 51, limit: 100, free: 49, stage: 'ok', approximate: true, price: '1,99 €',
      parts: [{ bucket: 'CONSUMER_GOODS', label: 'Waren', used: 48 }, { bucket: 'VEHICLE_PARTS', label: 'Fahrzeugzubehör', used: 3 }],
    });
    expect(view.buckets.find((b) => b.bucket === 'VEHICLE_PARTS')).toBeUndefined();
    expect(view.buckets.find((b) => b.bucket === 'AUTOS_X')).toMatchObject({ used: 150, limit: null, stage: 'ok' });
    expect(view.buckets[0].bucket).toBe('GENERAL');
  });

  it('is full at 96 goods + 4 vehicle parts', () => {
    const view = buildQuotaView(quota(96, [{ bucket: 'VEHICLE_PARTS', newAds: 4 }]), catalog)!;
    expect(view.limited).toMatchObject({ used: 100, free: 0, stage: 'full' });
    expect(partsText(view.limited!.parts)).toBe('Waren 96 + Fahrzeugzubehör 4');
  });

  it('falls back to plain counts while the catalog is not loaded or has no fee', () => {
    expect(buildQuotaView(quota(95), null)!.limited).toBeNull();
    const { insertion_fees: _drop, ...old } = catalog;
    const view = buildQuotaView(quota(95), old as Catalog)!;
    expect(view.limited).toBeNull();
    expect(view.buckets[0]).toMatchObject({ used: 95, limit: null, stage: 'ok' });
  });

  it('has the stage of the used count', () => {
    expect(buildQuotaView(quota(79), catalog)!.limited!.stage).toBe('ok');
    expect(buildQuotaView(quota(80), catalog)!.limited!.stage).toBe('hint');
    expect(buildQuotaView(quota(90), catalog)!.limited!.stage).toBe('warn');
    expect(buildQuotaView(quota(100), catalog)!.limited!.stage).toBe('full');
    expect(buildQuotaView(quota(104), catalog)!.limited!.free).toBe(0);
  });
});

describe('buildQuotaView: rows', () => {
  it('puts the summed general view first and keeps Kleinanzeigen\'s order for the rest', () => {
    const q: StatsQuota = {
      fetched_at: '2026-11-26T10:00:00.000Z',
      buckets: [
        { bucket: 'REAL_ESTATE', newAds: 1, liveAds: null },
        { bucket: 'VEHICLE_PARTS', newAds: 3, liveAds: null },
        { bucket: 'CONSUMER_GOODS', newAds: 51, liveAds: null },
        { bucket: 'CARS', newAds: 2, liveAds: null },
      ],
    };
    const view = buildQuotaView(q, catalog)!;
    expect(view.buckets.map((b) => b.bucket)).toEqual(['GENERAL', 'REAL_ESTATE', 'CARS']);
    expect(view.buckets[0]).toMatchObject({ label: 'Waren & Fahrzeugzubehör', used: 54 });
  });

  it('shows cars as „1 von 2 kostenlos“ without a limit, stage or note', () => {
    const cars = buildQuotaView(quota(10, [{ bucket: 'CARS', newAds: 1 }]), catalog)!.buckets.find((b) => b.bucket === 'CARS')!;
    expect(cars).toMatchObject({ label: 'Autos', limit: null, stage: 'ok', freeOf: 2, note: null });
    expect(bucketRowText(cars)).toBe('Autos 1 von 2 kostenlos');
    expect(bucketRowText({ ...cars, used: 3 })).toBe('Autos 3 (2 kostenlos)');
  });

  it('gives the figure of a bucket row without its label', () => {
    const cars = buildQuotaView(quota(10, [{ bucket: 'CARS', newAds: 1 }]), catalog)!.buckets.find((b) => b.bucket === 'CARS')!;
    expect(bucketFigureText(cars)).toBe('1 von 2 kostenlos');
    expect(bucketFigureText({ ...cars, used: 3 })).toBe('3 (2 kostenlos)');
    expect(bucketFigureText({ ...cars, freeOf: null })).toBe('1');
  });

  it('shows a combined vehicle bucket as a plain count with the note, unless cars are reported separately', () => {
    for (const bucket of ['MOTORS', 'MOTORS_PLUS_CARS']) {
      const row = buildQuotaView(quota(10, [{ bucket, newAds: 4 }]), catalog)!.buckets.find((b) => b.bucket === bucket)!;
      expect(bucketRowText(row)).toBe('Fahrzeuge 4');
      expect(row.note).toBe(VEHICLES_NOTE);
    }
    const withCars = buildQuotaView(quota(10, [{ bucket: 'CARS', newAds: 1 }, { bucket: 'MOTORS', newAds: 4 }]), catalog)!;
    expect(withCars.buckets.find((b) => b.bucket === 'MOTORS')!.note).toBeNull();
  });

  it('hides buckets without usage (plan T6), but always shows the general view, which carries the limit', () => {
    const q: StatsQuota = {
      fetched_at: '2026-11-26T10:00:00.000Z',
      buckets: [
        { bucket: 'REAL_ESTATE', newAds: 0, liveAds: null },
        { bucket: 'CONSUMER_GOODS', newAds: 0, liveAds: null },
        { bucket: 'CARS', newAds: 2, liveAds: null },
      ],
    };
    expect(buildQuotaView(q, catalog)!.buckets.map((b) => b.bucket)).toEqual(['GENERAL', 'CARS']);
  });

  it('shows nothing when no bucket has usage and Waren is not reported', () => {
    expect(buildQuotaView({ fetched_at: '2026-11-26T10:00:00.000Z', buckets: [{ bucket: 'REAL_ESTATE', newAds: 0, liveAds: null }] }, catalog)).toBeNull();
  });
});

describe('quotaForCategory', () => {
  const view = buildQuotaView(quota(94), catalog);

  it('is the limited view for a general or vehicle-parts category and null for vehicles, unknown and empty categories', () => {
    expect(quotaForCategory(view, catalog, GENERAL)?.used).toBe(94);
    expect(quotaForCategory(view, catalog, PARTS)?.used).toBe(94);
    expect(quotaForCategory(view, catalog, CARS)).toBeNull();
    expect(quotaForCategory(view, catalog, 'nope/1')).toBeNull();
    expect(quotaForCategory(view, catalog, '')).toBeNull();
    expect(quotaForCategory(null, catalog, GENERAL)).toBeNull();
  });
});

describe('generalUsage', () => {
  it('sums every general bucket and names the ones with new ads, goods first', () => {
    const usage = generalUsage(quota(10, [{ bucket: 'JOBS', newAds: 2 }, { bucket: 'VEHICLE_PARTS', newAds: 0 }, { bucket: 'CARS', newAds: 7 }]));
    expect(usage).toEqual({ used: 12, label: 'Waren & Jobs', parts: [{ bucket: 'CONSUMER_GOODS', label: 'Waren', used: 10 }, { bucket: 'JOBS', label: 'Jobs', used: 2 }] });
  });

  it('joins three names with a comma and „&“', () => {
    expect(generalUsage(quota(1, [{ bucket: 'VEHICLE_PARTS', newAds: 1 }, { bucket: 'JOBS', newAds: 1 }]))?.label).toBe('Waren, Fahrzeugzubehör & Jobs');
  });

  it('is named after the first bucket when none has new ads, and null without a general bucket', () => {
    expect(generalUsage({ fetched_at: '', buckets: [{ bucket: 'VEHICLE_PARTS', newAds: 0, liveAds: null }] })).toMatchObject({ used: 0, label: 'Fahrzeugzubehör' });
    expect(generalUsage({ fetched_at: '', buckets: [{ bucket: 'CARS', newAds: 3, liveAds: null }] })).toBeNull();
    expect(generalUsage(undefined)).toBeNull();
  });

  it('has no split text for a single bucket', () => {
    expect(partsText(generalUsage(quota(5))?.parts)).toBeNull();
  });
});

describe('countsAgainstQuota', () => {
  it('counts goods and vehicle parts, never cars or unknown categories', () => {
    expect(countsAgainstQuota(catalog, GENERAL)).toBe(true);
    expect(countsAgainstQuota(catalog, PARTS)).toBe(true);
    expect(countsAgainstQuota(catalog, CARS)).toBe(false);
    expect(countsAgainstQuota(catalog, 'nope/1')).toBe(false);
    expect(countsAgainstQuota(catalog, null)).toBe(false);
  });
});

describe('forecastPublish', () => {
  const ad = (file: string, category: string, id?: number) => ({ file, category, id });
  const at = (used: number) => buildQuotaView(quota(used), catalog);

  it('does not count ads of other buckets and says nothing when none is limited', () => {
    expect(forecastPublish([ad('a', CARS)], at(99), catalog)).toBeNull();
    expect(forecastPublish([ad('a', GENERAL)], null, catalog)).toBeNull();
    expect(forecastPublish([], at(99), catalog)).toBeNull();
  });

  it('needs no dialog below 80 % as long as everything fits', () => {
    expect(forecastPublish([ad('a', GENERAL)], at(79), catalog)).toMatchObject({ needsDialog: false, free: 21, requested: 1 });
  });

  it('needs a dialog from 80 % on', () => {
    expect(forecastPublish([ad('a', GENERAL)], at(80), catalog)).toMatchObject({ needsDialog: true, free: 20 });
  });

  it('needs a dialog below 80 % when the run crosses 100 %', () => {
    const many = Array.from({ length: 30 }, (_, i) => ad(`a${i}`, GENERAL));
    expect(forecastPublish(many, at(79), catalog)).toMatchObject({ needsDialog: true, requested: 30, free: 21 });
  });

  it('counts only the general ads of a mixed run', () => {
    const run = [ad('a', GENERAL), ad('b', CARS), ad('c', GENERAL)];
    expect(forecastPublish(run, at(97), catalog)).toMatchObject({ counted: ['a', 'c'], requested: 2, free: 3 });
  });
});

describe('dialogKind', () => {
  it('is full without a free slot, crossing when only some are free, fits otherwise', () => {
    expect(dialogKind({ free: 0, requested: 1 })).toBe('full');
    expect(dialogKind({ free: 3, requested: 8 })).toBe('crossing');
    expect(dialogKind({ free: 16, requested: 1 })).toBe('fits');
    expect(dialogKind({ free: 3, requested: 3 })).toBe('fits');
  });
});

describe('partialFilesOf', () => {
  const t = (file: string, id?: number) => ({ file, id });

  it('takes the first N counted ads in list order and keeps the ads that do not count', () => {
    const targets = [t('a'), t('b'), t('c'), t('d'), t('e')];
    expect(partialFilesOf(targets, ['a', 'c', 'd', 'e'], 2)).toEqual(['a', 'b', 'c']);
  });

  it('is not possible without a free slot or when a republication is among the targets', () => {
    expect(partialFilesOf([t('a')], ['a'], 0)).toBeNull();
    expect(partialFilesOf([t('a'), t('b', 5200000001)], ['a', 'b'], 1)).toBeNull();
  });
});

describe('selectedFirstOrder (one rule for the bulk bar and the ⋮ menu)', () => {
  it('puts the clicked ad first, then the list as shown without it', () => {
    expect(selectedFirstOrder(['c'], ['a', 'b', 'c', 'd'])).toEqual(['c', 'a', 'b', 'd']);
  });

  it('puts the selected ads first in the order of the list, then the rest of the list', () => {
    expect(selectedFirstOrder(new Set(['d', 'b']), ['a', 'b', 'c', 'd', 'e'])).toEqual(['b', 'd', 'a', 'c', 'e']);
  });

  it('keeps a selected ad the filtered list does not show (select mode pins it)', () => {
    expect(selectedFirstOrder(['x', 'b'], ['a', 'b'])).toEqual(['b', 'x', 'a']);
  });

  it('works without a list', () => {
    expect(selectedFirstOrder(['c'], undefined)).toEqual(['c']);
  });

  it('lets a partial publish take the selected ads even when they are far down the list', () => {
    const targets = ['a', 'b', 'c', 'd'].map((file) => ({ file }));
    const [first] = sortByOrder(targets, selectedFirstOrder(['d'], ['a', 'b', 'c', 'd']));
    expect(first.file).toBe('d');
  });
});
