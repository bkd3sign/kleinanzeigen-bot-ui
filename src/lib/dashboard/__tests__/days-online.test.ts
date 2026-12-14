import { describe, it, expect } from 'vitest';
import { daysOnline } from '../days-online';

const NOW = new Date(2026, 11, 13, 12, 0, 0).getTime();

describe('daysOnline', () => {
  it('is one for an ad activated today', () => {
    expect(daysOnline('13.12.2026', NOW)).toBe(1);
  });

  it('counts whole days since activation', () => {
    expect(daysOnline('3.12.2026', NOW)).toBe(10);
  });

  it('never returns zero for a future activation date', () => {
    expect(daysOnline('20.12.2026', NOW)).toBe(1);
  });

  it('is null without a date and for malformed values', () => {
    expect(daysOnline(null, NOW)).toBeNull();
    expect(daysOnline(undefined, NOW)).toBeNull();
    expect(daysOnline('13/12/2026', NOW)).toBeNull();
    expect(daysOnline('', NOW)).toBeNull();
  });
});
