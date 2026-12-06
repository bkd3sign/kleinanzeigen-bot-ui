// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Catalog } from '@/types/catalog';
import car from './fixtures/price-car.json';
import phoneFlat from './fixtures/price-phone-flat.json';
import { comparisonOf } from './fixtures/price-fixtures';
import phone from './fixtures/price-phone.json';
import noData from './fixtures/price-no-data.json';
import consoleFixture from './fixtures/price-console.json';

// No usable browser session: the action asks Node with the saved cookies (the fetch these tests stub).
vi.mock('@/lib/messaging/gateway', () => ({ kaSessionFetch: async () => null }));

import { fetchPriceComparison, loadPriceComparison, parsePriceComparison, priceAttributes, priceCategoryId } from '../price';
import { writeSessionFile } from '../management-api';

const catalog = JSON.parse(fs.readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const COOKIES = 'access_token=SECRET-COOKIE-VALUE; other=1';

let workspace: string;
beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-price-'));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(workspace, { recursive: true, force: true });
});

const answer = (body: unknown, status = 200) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body), { status }));

describe('parsePriceComparison', () => {
  it.each([['car', car], ['phone', phone], ['console', consoleFixture]])('decodes the recorded price answers (%s)', (_name, fixture) => {
    const c = comparisonOf(fixture.answer);
    expect(c.recommendedPrice).toBe(fixture.answer.recommendedPrice);
    expect(c.buckets).toHaveLength(20);
    expect(c.offers).toHaveLength(fixture.answer.ads.length);
    expect(c.offers[0]).toMatchObject({ title: expect.any(String), price: expect.any(Number), city: expect.any(String), date: expect.any(String) });
  });

  it('reads the condition attribute of an offer', () => {
    expect(comparisonOf(phone.answer).offers.map((o) => o.condition)).toContain('Sehr Gut');
    expect(comparisonOf(car.answer).offers[0].condition).toBeNull();
  });

  it('decodes the real flat devalue encoding to the same comparison', () => {
    expect(parsePriceComparison(phoneFlat)).toEqual(comparisonOf(phone.answer));
  });

  it('rejects other shapes', () => {
    expect(parsePriceComparison({ ads: [] })).toBeNull();
    expect(parsePriceComparison([null])).toBeNull();
    expect(parsePriceComparison('x')).toBeNull();
  });

  it('an answer without buckets or offers is no data, not a changed format', () => {
    expect(parsePriceComparison({ ...phone.answer, ads: [] })).toBe('no-data');
    expect(parsePriceComparison({ ...phone.answer, priceRange: [] })).toBe('no-data');
  });
});

describe('parsePriceComparison null figures', () => {
  it('null figures with empty buckets and offers (live answer) are no data', () => {
    expect(parsePriceComparison(noData)).toBe('no-data');
  });

  it('null figures next to real buckets and offers stay a changed format', () => {
    expect(parsePriceComparison({ ...phone.answer, recommendedPrice: null })).toBeNull();
  });
});

describe('priceAttributes', () => {
  it('attribute keys are sent without suffix', () => {
    expect(priceAttributes(catalog, '161/173/apple', { art_s: 'apple', color_s: 'black', storage_s: '' })).toEqual({
      'handy_telekom.art': 'apple',
      'handy_telekom.color': 'black',
    });
  });

  it('takes values stored under the full key and ignores unknown ones', () => {
    expect(priceAttributes(catalog, '210/216', { 'autos.km_i': '120000', unknown_s: 'x' })).toEqual({ 'autos.km': '120000' });
    expect(priceAttributes(catalog, '999/1', { art_s: 'x' })).toEqual({});
  });

  it('category id is the last numeric segment', () => {
    expect(priceCategoryId('161/173/apple')).toBe(173);
    expect(priceCategoryId('210/216')).toBe(216);
    expect(priceCategoryId('apple')).toBeNull();
  });
});

describe('priceAttributes brand values', () => {
  it('sends option values for brand fields stored as display text: the recorded car request', () => {
    const stored = { marke_s: 'BMW', model_s: '3er', km_i: '120000', ez_i: '2018', ezm_i: '5' };
    expect(priceAttributes(catalog, '210/216/bmw/3er', stored)).toEqual(car.request.attributes);
  });

  it('keeps an option value as it is, and a text the catalog does not know', () => {
    expect(priceAttributes(catalog, '210/216/bmw/3er', { marke_s: 'bmw' })['autos.marke']).toBe('bmw');
    expect(priceAttributes(catalog, '210/216/bmw/3er', { marke_s: 'Unbekannt' })['autos.marke']).toBe('Unbekannt');
  });

  it('maps a brand with a space (Mercedes Benz → mercedes_benz)', () => {
    expect(priceAttributes(catalog, '210/216/mercedes_benz', { marke_s: 'Mercedes Benz' })['autos.marke']).toBe('mercedes_benz');
  });
});

describe('fetchPriceComparison', () => {
  const request = { title: 'Smartphone', categoryId: 173, attributes: { 'handy_telekom.art': 'apple' } };

  it('posts the request with the session and PRIVATE poster', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    const spy = answer(phone.answer);
    const result = await fetchPriceComparison(workspace, request);
    expect(result.status).toBe('ok');
    const [url, init] = spy.mock.calls[0];
    expect(String(url)).toBe('https://www.kleinanzeigen.de/_actions/postListingWeb.suggestions.getPriceRecommendations/');
    expect(JSON.parse(init?.body as string)).toEqual({ ...request, posterType: 'PRIVATE' });
    expect((init?.headers as Record<string, string>).Cookie).toBe(COOKIES);
  });

  it('no session gives no comparison and asks nothing', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    expect(await fetchPriceComparison(workspace, request)).toEqual({ status: 'no-session' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('changed shape gives no comparison and one warning', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    answer({ prices: [] });
    expect(await fetchPriceComparison(workspace, request)).toEqual({ status: 'format-changed' });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('an empty answer is no data and warns about nothing', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    answer({ ...phone.answer, priceRange: [], ads: [] });
    expect(await fetchPriceComparison(workspace, request)).toEqual({ status: 'no-data' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('the live answer for a title without comparable offers is no data: no warning', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    answer(noData);
    expect(await fetchPriceComparison(workspace, request)).toEqual({ status: 'no-data' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('401 is expired, 403 and 429 are blocked', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    answer({}, 401);
    expect(await fetchPriceComparison(workspace, request)).toEqual({ status: 'expired' });
    vi.restoreAllMocks();
    answer({}, 429);
    expect(await fetchPriceComparison(workspace, request)).toEqual({ status: 'blocked' });
  });
});

describe('loadPriceComparison', () => {
  it('sends the numeric category id and the attributes without suffix', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    const spy = answer(phone.answer);
    await loadPriceComparison(workspace, catalog, { title: ' Smartphone ', category: '161/173/apple', special_attributes: { art_s: 'apple' } });
    expect(JSON.parse(spy.mock.calls[0][1]?.body as string)).toEqual({
      title: 'Smartphone', categoryId: 173, attributes: { 'handy_telekom.art': 'apple' }, posterType: 'PRIVATE',
    });
  });

  it('asks nothing without title or category id', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    const spy = vi.spyOn(globalThis, 'fetch');
    expect(await loadPriceComparison(workspace, catalog, { title: ' ', category: '161/173/apple' })).toEqual({ status: 'not-asked' });
    expect(await loadPriceComparison(workspace, catalog, { title: 'x', category: 'apple' })).toEqual({ status: 'not-asked' });
    expect(spy).not.toHaveBeenCalled();
  });

  it('asks nothing for a category whose rules hide the price', async () => {
    writeSessionFile(workspace, COOKIES, 1);
    const spy = vi.spyOn(globalThis, 'fetch');
    const priceless = Object.entries(catalog.category_rules ?? {}).find(([, r]) => !r.priceConfig.enabled)?.[0];
    const id = Object.entries(catalog.categories).find(([k, e]) => e.rules === priceless && priceCategoryId(k) !== null)?.[0];
    expect(id).toBeDefined();
    expect(await loadPriceComparison(workspace, catalog, { title: 'Wohnung', category: id! })).toEqual({ status: 'not-asked' });
    expect(spy).not.toHaveBeenCalled();
  });
});
