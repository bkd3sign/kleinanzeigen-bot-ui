import { describe, it, expect } from 'vitest';
import { priceDropStats } from '../price-drop';
import { ad } from './fixtures';

const apr = { enabled: true, strategy: 'PERCENTAGE' as const, amount: 10, min_price: 10 };

describe('priceDropStats', () => {
  it('has no average without ads under reduction', () => {
    expect(priceDropStats([])).toEqual({ active: 0, averageDropPercent: null });
    expect(priceDropStats([ad({ price: 50 })])).toEqual({ active: 0, averageDropPercent: null });
  });

  it('counts ads with a rule that was not applied yet but leaves them out of the average', () => {
    expect(priceDropStats([ad({ price: 100, auto_price_reduction: apr })])).toEqual({ active: 1, averageDropPercent: null });
  });

  it('averages the drop against the original price over the reduced ads', () => {
    const out = priceDropStats([
      ad({ price: 100, price_reduction_count: 1, auto_price_reduction: apr }), // 90 → 10 %
      ad({ price: 200, price_reduction_count: 2, auto_price_reduction: apr }), // 162 → 19 %
      ad({ price: 80, auto_price_reduction: apr }),
      ad({ price: 80, auto_price_reduction: { ...apr, enabled: false } }),
    ]);
    expect(out.active).toBe(3);
    expect(out.averageDropPercent).toBe(15); // (10 + 19) / 2 = 14.5
  });

  it('stops the drop at the minimum price', () => {
    const out = priceDropStats([ad({ price: 100, price_reduction_count: 30, auto_price_reduction: apr })]);
    expect(out.averageDropPercent).toBe(90);
  });
});
