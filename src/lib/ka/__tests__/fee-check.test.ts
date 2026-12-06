import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import type { Catalog } from '@/types/catalog';
import type { AdListItem } from '@/types/ad';
import type { StatsFile } from '@/types/stats';
import type { ListedAd } from '@/lib/ads/ad-list';

const callKaAction = vi.hoisted(() => vi.fn());
vi.mock('../action', async (orig) => ({ ...(await orig<typeof import('../action')>()), callKaAction }));

import { asksKleinanzeigen, checkAdFee, feeCountsOf, feeStopsOf, feeStopsText, parseMotorsFee } from '../fee-check';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const stats = (fetchedAt = 'a', used = 10): StatsFile => ({
  last_updated: null, ads: {}, quota: { fetched_at: fetchedAt, buckets: [{ bucket: 'CONSUMER_GOODS', newAds: used, liveAds: null }] },
}) as unknown as StatsFile;

const KA_REASON = 'Für das Einstellen von Autos ab einem Preis von 30.000 € wird eine Einstellgebühr in Höhe von 9,99 € (inkl. MwSt.) berechnet.';
const paid = { isFeeRequired: true, fee: { price: '9,99', reason: { code: 'PRICE', description: KA_REASON } } };

const item = (over: Partial<AdListItem>): AdListItem => ({
  title: 't', active: true, type: 'OFFER', images: 0, repost_count: 0, price_reduction_count: 0, has_description: true,
  is_changed: false, is_orphaned: false, is_archived: false, file: 'ads/x.yaml', ...over,
}) as AdListItem;

beforeEach(() => callKaAction.mockReset());

describe('parseMotorsFee', () => {
  it('takes Kleinanzeigen\'s amount and reason 1:1', () => {
    expect(parseMotorsFee(paid)).toEqual({ reason: 'price', price: '9,99 €', source: 'ka', approximate: false, text: KA_REASON });
  });
  it('reads „free“ and rejects an unknown shape', () => {
    expect(parseMotorsFee({ isFeeRequired: false })).toBe('free');
    expect(parseMotorsFee({ foo: 1 })).toBeNull();
    expect(parseMotorsFee(undefined)).toBeNull();
  });
});

describe('checkAdFee', () => {
  it('asks Kleinanzeigen for a car and shows its answer', async () => {
    callKaAction.mockResolvedValue({ status: 'ok', answer: paid });
    const notice = await checkAdFee('/ws1', catalog, [], { category: '210/216', price: 35_000 }, stats('a'));
    expect(callKaAction).toHaveBeenCalledWith('/ws1', 'postListingWeb.motorsFee.getMotorsFee', { categoryId: 216, price: 35_000 });
    expect(notice).toMatchObject({ source: 'ka', price: '9,99 €', text: KA_REASON });
  });

  it('falls back to the help rule when Kleinanzeigen does not answer', async () => {
    callKaAction.mockResolvedValue({ status: 'blocked' });
    const notice = await checkAdFee('/ws2', catalog, [], { category: '210/216', price: 35_000 }, stats('a'));
    expect(notice).toMatchObject({ source: 'help', reason: 'price' });
  });

  it('treats a busy browser like an unreachable one (help rule, no live data)', async () => {
    callKaAction.mockResolvedValue({ status: 'busy' });
    expect(await checkAdFee('/wsBusy', catalog, [], { category: '210/216', price: 35_000 }, stats('a'))).toMatchObject({ source: 'help' });
  });

  it('trusts a live „free“ over the price rule', async () => {
    callKaAction.mockResolvedValue({ status: 'ok', answer: { isFeeRequired: false } });
    expect(await checkAdFee('/ws3', catalog, [], { category: '210/216', price: 35_000 }, stats('a'))).toBeNull();
  });

  it('caches an answer until the next sync', async () => {
    callKaAction.mockResolvedValue({ status: 'ok', answer: paid });
    await checkAdFee('/ws4', catalog, [], { category: '210/216', price: 40_000 }, stats('a'));
    await checkAdFee('/ws4', catalog, [], { category: '210/216', price: 40_000 }, stats('a'));
    expect(callKaAction).toHaveBeenCalledTimes(1);
    await checkAdFee('/ws4', catalog, [], { category: '210/216', price: 40_000 }, stats('b'));
    expect(callKaAction).toHaveBeenCalledTimes(2);
  });

  it('never asks Kleinanzeigen for other categories or a car without price', async () => {
    expect(await checkAdFee('/ws5', catalog, [], { category: '161/173', price: 50_000 }, stats())).toBeNull();
    expect(await checkAdFee('/ws5', catalog, [], { category: '210/216', price: null }, stats())).toBeNull();
    expect(callKaAction).not.toHaveBeenCalled();
  });

  it('reports a full goods quota', async () => {
    expect(await checkAdFee('/ws6', catalog, [], { category: '161/173', price: 5 }, stats('a', 100))).toMatchObject({ reason: 'quota-full' });
  });
});

describe('feeCountsOf', () => {
  it('counts ads of the same fee set, leaves out the checked one and old ones', () => {
    const now = Date.parse('2026-11-27T12:00:00Z');
    const items = [
      item({ file: 'a', id: 1, category: '195/197/mieten', created_on: '2026-11-20T10:00:00' }),
      item({ file: 'b', id: 2, category: '195/197/kaufen', created_on: '2026-09-01T10:00:00' }),
      item({ file: 'c', id: 3, category: '195/197/mieten', created_on: '2026-11-25T10:00:00' }),
      item({ file: 'd', category: '161/173', created_on: '2026-11-25T10:00:00' }),
    ];
    expect(feeCountsOf(catalog, items, stats(), '195/197/mieten', 'c', now)).toEqual({ live: 0, recent: 1 });
  });

  it('counts a real-estate group by its cluster, not by fee set: flat and house share „Wohnimmobilien“', () => {
    const now = Date.parse('2026-11-27T12:00:00Z');
    const items = [
      item({ file: 'a', id: 1, category: '195/203', created_on: '2026-11-25T10:00:00' }),
      item({ file: 'b', id: 2, category: '195/208', created_on: '2026-11-25T10:00:00' }),
    ];
    // 195/203 and 195/208 are two fee sets (other prices) of one group
    expect(feeCountsOf(catalog, items, stats(), '195/203', 'x', now)).toEqual({ live: 0, recent: 2 });
    expect(feeCountsOf(catalog, items, stats(), '195/208', 'x', now)).toEqual({ live: 0, recent: 2 });
  });

  it('falls back to the fee-set id when a set has no cluster name', () => {
    const named = structuredClone(catalog);
    const fees = named.insertion_fees as NonNullable<Catalog['insertion_fees']>;
    fees['7799046d'] = { ...fees['7799046d'], clusterName: '' };
    fees['e880402f'] = { ...fees['e880402f'], clusterName: '' };
    const now = Date.parse('2026-11-27T12:00:00Z');
    const items = [
      item({ file: 'a', id: 1, category: '195/203', created_on: '2026-11-25T10:00:00' }),
      item({ file: 'b', id: 2, category: '195/208', created_on: '2026-11-25T10:00:00' }),
    ];
    expect(feeCountsOf(named, items, stats(), '195/203', 'x', now)).toEqual({ live: 0, recent: 1 });
  });
});

describe('asksKleinanzeigen', () => {
  it('is true only for a car with a price', () => {
    expect(asksKleinanzeigen(catalog, { category: '210/216', price: 100 })).toBe(true);
    expect(asksKleinanzeigen(catalog, { category: '210/216', price: 0 })).toBe(false);
    expect(asksKleinanzeigen(catalog, { category: '210/216', price: null })).toBe(false);
    expect(asksKleinanzeigen(catalog, { category: '161/173', price: 50_000 })).toBe(false);
    expect(asksKleinanzeigen(catalog, { category: '195/197/mieten', price: 50_000 })).toBe(false);
    expect(asksKleinanzeigen(catalog, { category: null, price: 5 })).toBe(false);
  });
});

describe('the live answer cache', () => {
  const T0 = Date.parse('2026-11-27T10:00:00Z');
  const ask = (ws: string, price: number) => checkAdFee(ws, catalog, [], { category: '210/216', price }, stats('a'));
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); });
  afterEach(() => { vi.useRealTimers(); });

  it('keeps a real answer for 10 minutes, then asks again', async () => {
    callKaAction.mockResolvedValue({ status: 'ok', answer: paid });
    await ask('/wsExpiry', 40_000);
    vi.setSystemTime(T0 + 10 * 60_000 - 1);
    await ask('/wsExpiry', 40_000);
    expect(callKaAction).toHaveBeenCalledTimes(1);
    vi.setSystemTime(T0 + 10 * 60_000 + 1);
    await ask('/wsExpiry', 40_000);
    expect(callKaAction).toHaveBeenCalledTimes(2);
  });

  it('keeps a failed answer for a minute: no repeated calls while Kleinanzeigen refuses', async () => {
    callKaAction.mockResolvedValue({ status: 'unreachable' });
    expect(await ask('/wsFailed', 40_000)).toMatchObject({ source: 'help' });
    vi.setSystemTime(T0 + 59_000);
    expect(await ask('/wsFailed', 40_000)).toMatchObject({ source: 'help' });
    expect(callKaAction).toHaveBeenCalledTimes(1);
    vi.setSystemTime(T0 + 60_001);
    await ask('/wsFailed', 40_000);
    expect(callKaAction).toHaveBeenCalledTimes(2);
  });

  // A fresh module per test: the cache is module state, and these two count its entries exactly.
  const freshAsk = async () => {
    vi.resetModules();
    const { checkAdFee: fresh } = await import('../fee-check');
    return (ws: string, price: number) => fresh(ws, catalog, [], { category: '210/216', price }, stats('a'));
  };

  it('is bounded: at 500 entries the oldest valid one is dropped to make room', async () => {
    const fresh = await freshAsk();
    callKaAction.mockResolvedValue({ status: 'ok', answer: paid });
    for (let i = 0; i < 501; i++) await fresh('/wsCap', 30_000 + i);
    expect(callKaAction).toHaveBeenCalledTimes(501);
    await fresh('/wsCap', 30_000 + 500); // newest still cached
    await fresh('/wsCap', 30_001); // second oldest still cached
    expect(callKaAction).toHaveBeenCalledTimes(501);
    await fresh('/wsCap', 30_000); // oldest was dropped
    expect(callKaAction).toHaveBeenCalledTimes(502);
  });

  it('prunes expired entries first: a full cache loses its expired one, not its oldest valid one', async () => {
    const fresh = await freshAsk();
    callKaAction.mockResolvedValue({ status: 'ok', answer: paid });
    await fresh('/wsPrune', 30_000); // oldest, valid for 10 minutes
    callKaAction.mockResolvedValueOnce({ status: 'unreachable' });
    await fresh('/wsPrune', 30_001); // a failed answer: expires after 60 s
    for (let i = 2; i < 500; i++) await fresh('/wsPrune', 30_000 + i); // 500 entries in all
    expect(callKaAction).toHaveBeenCalledTimes(500);

    vi.setSystemTime(T0 + 61_000); // only the failed answer is expired now
    await fresh('/wsPrune', 31_000); // full: the expired entry goes, nothing else has to
    expect(callKaAction).toHaveBeenCalledTimes(501);
    await fresh('/wsPrune', 30_000); // the oldest valid one survived
    expect(callKaAction).toHaveBeenCalledTimes(501);
    await fresh('/wsPrune', 30_001); // the expired one is asked again
    expect(callKaAction).toHaveBeenCalledTimes(502);
  });
});

describe('feeStopsOf and feeStopsText', () => {
  const listed = (file: string, title: string) => ({ item: { file, title }, abs: file }) as unknown as ListedAd;
  const a = listed('a', 'Porsche');
  const b = listed('b', 'Garage');
  const g = listed('g', 'Hemd');
  const notices = {
    a: { reason: 'price', price: '9,99 €', text: 't', source: 'ka', approximate: false },
    b: { reason: 'new-limit', price: '19,99 €', text: 't', source: 'catalog', approximate: true },
    g: { reason: 'quota-full', price: '1,99 €', text: 't', source: 'catalog', approximate: false },
  } as const;

  it('stops an attended publish for exact fees only', () => {
    expect(feeStopsOf([a, b, g], notices).map((s) => s.ad)).toEqual([a]);
  });

  it('an unattended run also stops for estimates, never for the quota (that has its own logic)', () => {
    expect(feeStopsOf([a, b, g], notices, { estimates: true }).map((s) => s.ad)).toEqual([a, b]);
  });

  it('names the ads with price and marks estimates', () => {
    expect(feeStopsText(feeStopsOf([a, b], notices, { estimates: true }))).toBe('Porsche (9,99 €), Garage (19,99 €, geschätzt)');
    expect(feeStopsText([{ ad: b, notice: { ...notices.b, price: null } }])).toBe('Garage (geschätzt)');
  });
});
