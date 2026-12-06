import { describe, it, expect } from 'vitest';
import { priceHintLine } from '../price-hint-line';

describe('priceHintLine', () => {
  it('joins market range and note', () => {
    expect(priceHintLine({ market_low: 30, market_high: 60, condition_note: 'gebraucht, guter Zustand' }))
      .toBe('Marktwert gebraucht 30–60 € · gebraucht, guter Zustand');
  });
  it('shows what exists', () => {
    expect(priceHintLine({ condition_note: 'neuwertig' })).toBe('neuwertig');
    expect(priceHintLine({ market_low: 1, market_high: 2 })).toBe('Marktwert gebraucht 1–2 €');
  });
  it('is empty without a hint or with an incomplete range', () => {
    expect(priceHintLine(undefined)).toBe('');
    expect(priceHintLine({ market_low: 5, market_high: null })).toBe('');
  });
});
