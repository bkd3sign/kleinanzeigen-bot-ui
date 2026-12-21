import { describe, expect, it } from 'vitest';
import { formatSignedPercent } from '@/lib/format-number';
import type { AdListItem } from '@/types/ad';
import type { PriceSuggestion } from '@/types/stats';
import { gapTone, isAboveSuggestion, oldestFetchedAt, priceGapOf, priceGapPercent, priceGapRows } from '../price-gap';

const suggestion = (recommended: number, fetched_at = '2026-12-10T10:00:00Z'): PriceSuggestion => ({ recommended, min: recommended - 10, max: recommended + 10, offers: 5, for_input: 'k', fetched_at });
const ad = (id: number, price: number, title = `A${id}`) => ({ id, title, price, price_type: 'FIXED', file: `ad_${id}.yaml` }) as unknown as AdListItem;
/** The `price-suggestions/latest` answer: the stored recommendation by ad id. */
const stored = (entries: Record<string, PriceSuggestion | undefined>): Record<string, PriceSuggestion> =>
  Object.fromEntries(Object.entries(entries).flatMap(([id, s]) => (s ? [[id, s]] : [])));

describe('priceGapPercent', () => {
  it('is the percent of the recommendation the price lies above (negative below)', () => {
    expect(priceGapPercent(118, 100)).toBeCloseTo(18);
    expect(priceGapPercent(90, 100)).toBeCloseTo(-10);
    expect(priceGapPercent(100, 100)).toBe(0);
  });
  it('is null without a usable price or recommendation', () => {
    expect(priceGapPercent(0, 100)).toBeNull();
    expect(priceGapPercent(100, 0)).toBeNull();
    expect(priceGapPercent(NaN, 100)).toBeNull();
  });
});

describe('gapTone', () => {
  it.each([
    [25, 'red'], [18, 'red'], [10, 'red'],
    [9.9, 'yellow'], [7, 'yellow'], [5.1, 'yellow'],
    [5, 'green'], [0, 'green'], [-3, 'green'], [-10, 'green'],
  ] as const)('%d %% is %s', (percent, tone) => {
    expect(gapTone(percent)).toBe(tone);
  });
  it('counts from +10 % as above the suggestion', () => {
    expect(isAboveSuggestion(10)).toBe(true);
    expect(isAboveSuggestion(9.9)).toBe(false);
  });
});

describe('priceGapOf', () => {
  it('measures the price of one ad against its suggestion', () => {
    const row = priceGapOf(ad(1, 118), suggestion(100))!;
    expect([Math.round(row.gap), row.tone, row.price]).toEqual([18, 'red', 118]);
  });
  it('is null without a suggestion or a usable pair', () => {
    expect(priceGapOf(ad(1, 118), undefined)).toBeNull();
    expect(priceGapOf(ad(1, 0), suggestion(100))).toBeNull();
    expect(priceGapOf(ad(1, 100), suggestion(0))).toBeNull();
  });
});

describe('priceGapRows', () => {
  it('lists ads with a stored suggestion, furthest above first, with their tone', () => {
    const rows = priceGapRows([ad(1, 100), ad(2, 130), ad(3, 90), ad(4, 50)], stored({ 1: suggestion(100), 2: suggestion(100), 3: suggestion(100) }));
    expect(rows.map((r) => [r.ad.id, Math.round(r.gap), r.tone])).toEqual([[2, 30, 'red'], [1, 0, 'green'], [3, -10, 'green']]);
  });
  it('is empty without suggestions', () => {
    expect(priceGapRows([ad(1, 100)], undefined)).toEqual([]);
    expect(priceGapRows([ad(1, 100)], stored({ 1: undefined }))).toEqual([]);
  });
});

describe('oldestFetchedAt', () => {
  it('returns the earliest valid timestamp', () => {
    const rows = priceGapRows([ad(1, 100), ad(2, 100)], stored({ 1: suggestion(100, '2026-12-10T10:00:00Z'), 2: suggestion(100, '2026-12-05T10:00:00Z') }));
    expect(oldestFetchedAt(rows)).toBe('2026-12-05T10:00:00Z');
    expect(oldestFetchedAt([])).toBeNull();
  });
});

describe('formatSignedPercent', () => {
  it('prints a sign and whole percent', () => {
    expect(formatSignedPercent(18.4)).toBe('+18 %');
    expect(formatSignedPercent(-6.2)).toBe('−6 %');
    expect(formatSignedPercent(0.2)).toBe('0 %');
  });
});
