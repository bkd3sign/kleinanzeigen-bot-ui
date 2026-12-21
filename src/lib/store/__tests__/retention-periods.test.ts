import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_RETENTION_OPTIONS, ADS_RETENTION_OPTIONS, estimateAdHistoryBytes, isShorter, nextShorter, periodLabel, periodMonths,
} from '../retention-periods';

describe('retention periods', () => {
  it('offers the periods of the decision: Anzeigen 1/3/6 months, 1/2/5 years, unlimited; Konto und System without 3 months', () => {
    expect([...ADS_RETENTION_OPTIONS]).toEqual(['1m', '3m', '6m', '1y', '2y', '5y', 'unlimited']);
    expect([...ACCOUNT_RETENTION_OPTIONS]).toEqual(['1m', '6m', '1y', '2y', '5y', 'unlimited']);
  });

  it('orders periods by length, unlimited last', () => {
    expect(periodMonths('3m')).toBe(3);
    expect(periodMonths('2y')).toBe(24);
    expect(periodMonths('unlimited')).toBe(Infinity);
    expect(isShorter('1y', '6m')).toBe(true);
    expect(isShorter('1y', '1y')).toBe(false);
    expect(isShorter('1y', '2y')).toBe(false);
    expect(isShorter('unlimited', '5y')).toBe(true);
    expect(isShorter('5y', 'unlimited')).toBe(false);
  });

  it('names the next shorter option of a list', () => {
    expect(nextShorter(ADS_RETENTION_OPTIONS, '1y')).toBe('6m');
    expect(nextShorter(ADS_RETENTION_OPTIONS, 'unlimited')).toBe('5y');
    expect(nextShorter(ADS_RETENTION_OPTIONS, '1m')).toBeNull();
    expect(nextShorter(ACCOUNT_RETENTION_OPTIONS, '6m')).toBe('1m');
  });

  it('words each period in German', () => {
    expect(ADS_RETENTION_OPTIONS.map(periodLabel)).toEqual(['1 Monat', '3 Monate', '6 Monate', '1 Jahr', '2 Jahre', '5 Jahre', 'Unbegrenzt']);
  });

  it('estimates the ad history from the ad count; unlimited has no estimate', () => {
    expect(estimateAdHistoryBytes('unlimited', 100)).toBeNull();
    expect(estimateAdHistoryBytes('1y', 0)).toBe(0);
    // 1,000 ads over a year at 129 B per ad and day: close to the 42–45 MB measured for the design
    const year = estimateAdHistoryBytes('1y', 1000) as number;
    expect(year).toBeGreaterThan(42e6);
    expect(year).toBeLessThan(48e6);
    expect(estimateAdHistoryBytes('2y', 10)).toBeGreaterThan(estimateAdHistoryBytes('1y', 10) as number);
  });
});
