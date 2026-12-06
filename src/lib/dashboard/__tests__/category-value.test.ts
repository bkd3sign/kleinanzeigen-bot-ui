import { describe, it, expect } from 'vitest';
import { adValue, categoryCounts, categoryValues, percentOf, UNCATEGORIZED } from '../category-value';
import { ad } from './fixtures';

describe('adValue', () => {
  it('uses the list price, 0 without one', () => {
    expect(adValue(ad({ price: 40 }))).toBe(40);
    expect(adValue(ad())).toBe(0);
  });

  it('uses the reduced price while a reduction runs', () => {
    const reduced = ad({ price: 100, price_reduction_count: 2, auto_price_reduction: { enabled: true, strategy: 'PERCENTAGE', amount: 10, min_price: 50 } });
    expect(adValue(reduced)).toBe(81);
  });
});

describe('categoryValues', () => {
  it('sums the current prices per category, biggest value first', () => {
    const out = categoryValues([ad({ category: 'a', price: 10 }), ad({ category: 'b', price: 70 }), ad({ category: 'a', price: 30 })]);
    expect(out).toEqual([
      { cat: 'b', count: 1, value: 70 },
      { cat: 'a', count: 2, value: 40 },
    ]);
  });

  it('groups ads without a category and breaks ties by count, then name', () => {
    const out = categoryValues([ad({ price: 5 }), ad({ category: 'z', price: 5 }), ad({ category: 'y', price: 5 }), ad({ category: 'y', price: 0 })]);
    expect(out.map((c) => c.cat)).toEqual(['y', UNCATEGORIZED, 'z']);
  });

  it('is empty for no ads', () => {
    expect(categoryValues([])).toEqual([]);
  });
});

describe('categoryCounts', () => {
  it('orders by number of ads', () => {
    const out = categoryCounts([ad({ category: 'a', price: 500 }), ad({ category: 'b' }), ad({ category: 'b' })]);
    expect(out.map((c) => [c.cat, c.count])).toEqual([['b', 2], ['a', 1]]);
  });
});

describe('percentOf', () => {
  it('rounds to whole percent and guards an empty total', () => {
    expect(percentOf(1, 3)).toBe(33);
    expect(percentOf(2, 3)).toBe(67);
    expect(percentOf(5, 0)).toBe(0);
  });
});
