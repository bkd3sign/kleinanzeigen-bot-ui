import { describe, it, expect } from 'vitest';
import { adPriceDisplay } from '../price-display';

describe('adPriceDisplay', () => {
  it('returns no price without one, keeping the VB suffix', () => {
    expect(adPriceDisplay({ price_type: 'NEGOTIABLE' })).toEqual({ price: null, was: null, suffix: ' VB' });
  });

  it('shows the listed price when nothing was reduced', () => {
    expect(adPriceDisplay({ price: 100, price_type: 'FIXED', price_reduction_count: 0 })).toEqual({ price: 100, was: null, suffix: '' });
  });

  it('shows the reduced price with the listed one as `was`', () => {
    const ad = {
      price: 100,
      price_type: 'NEGOTIABLE',
      auto_price_reduction: { enabled: true, strategy: 'FIXED' as const, amount: 10, min_price: 0, delay_reposts: 0, delay_days: 0 },
      price_reduction_count: 2,
    };
    expect(adPriceDisplay(ad)).toEqual({ price: 80, was: 100, suffix: ' VB' });
  });

  it('drops `was` when the reduction ends at the listed price', () => {
    const ad = {
      price: 100,
      auto_price_reduction: { enabled: true, strategy: 'FIXED' as const, amount: 10, min_price: 100, delay_reposts: 0, delay_days: 0 },
      price_reduction_count: 1,
    };
    expect(adPriceDisplay(ad)).toEqual({ price: 100, was: null, suffix: '' });
  });
});
