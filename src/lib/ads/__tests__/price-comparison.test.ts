// @vitest-environment node
import { describe, it, expect } from 'vitest';
import phone from '@/lib/ka/__tests__/fixtures/price-phone.json';
import { comparisonOf } from '@/lib/ka/__tests__/fixtures/price-fixtures';
import { chartBars, markerPercent, offersOfTab, rangeLine, takeOverPrice } from '../price-comparison';

const c = comparisonOf(phone.answer);

describe('price comparison display logic', () => {
  it('tabs split the offers by the typical range', () => {
    const low = offersOfTab(c, 'low');
    const typical = offersOfTab(c, 'typical');
    const high = offersOfTab(c, 'high');
    expect(low.every((o) => o.price < c.minTypicalRange)).toBe(true);
    expect(typical.every((o) => o.price >= c.minTypicalRange && o.price <= c.maxTypicalRange)).toBe(true);
    expect(high.every((o) => o.price > c.maxTypicalRange)).toBe(true);
    expect(low.length + typical.length + high.length).toBe(c.offers.length);
    expect(offersOfTab(c, 'all')).toHaveLength(c.offers.length);
    expect(low.length && typical.length && high.length).toBeGreaterThan(0);
  });

  it('range lines name the range of the tab', () => {
    expect(rangeLine(c, 'typical')).toEqual({ text: 'Typische Angebote', range: '247 € bis 338 €' });
    const high = rangeLine(c, 'high');
    expect(high.text).toBe('Angebote mit hohem Preis');
    expect(high.range).toBe('349 € bis 375 €');
    expect(rangeLine({ ...c, offers: [] }, 'low')).toEqual({ text: 'Angebote mit niedrigem Preis: keine', range: null });
  });

  it('chart bars scale to the fullest bucket and mark the typical range for Alle and Typisch', () => {
    for (const tab of ['all', 'typical'] as const) {
      const bars = chartBars(c, tab);
      expect(bars).toHaveLength(20);
      expect(Math.max(...bars.map((b) => b.share))).toBe(1);
      expect(bars[0].highlighted).toBe(false);
      expect(bars[8].highlighted).toBe(true);
    }
  });

  it('each tab highlights the bars of its own range', () => {
    const prices = c.buckets.map((b) => b.price);
    const flagged = (tab: 'low' | 'high') => chartBars(c, tab).flatMap((b, i) => (b.highlighted ? [prices[i]] : []));
    expect(flagged('low').length).toBeGreaterThan(0);
    expect(flagged('low').every((p) => p < c.minTypicalRange)).toBe(true);
    expect(flagged('high').length).toBeGreaterThan(0);
    expect(flagged('high').every((p) => p > c.maxTypicalRange)).toBe(true);
    const typical = chartBars(c, 'typical').map((b) => b.highlighted);
    expect(chartBars(c, 'low').map((b) => b.highlighted)).not.toEqual(typical);
    expect(chartBars(c, 'high').map((b) => b.highlighted)).not.toEqual(typical);
  });

  it('marker sits between the first and last bucket', () => {
    const p = markerPercent(c);
    expect(p).toBeGreaterThan(30);
    expect(p).toBeLessThan(40);
    expect(markerPercent({ ...c, recommendedPrice: 9999 })).toBe(100);
  });

  it('take-over button sets the recommended price and keeps a priced type', () => {
    expect(takeOverPrice(c, 'FIXED')).toEqual({ price: 287 });
    expect(takeOverPrice(c, 'NEGOTIABLE')).toEqual({ price: 287 });
  });

  it('take-over switches GIVE_AWAY and NOT_APPLICABLE to NEGOTIABLE', () => {
    expect(takeOverPrice(c, 'GIVE_AWAY')).toEqual({ price: 287, priceType: 'NEGOTIABLE' });
    expect(takeOverPrice(c, 'NOT_APPLICABLE')).toEqual({ price: 287, priceType: 'NEGOTIABLE' });
  });
});
