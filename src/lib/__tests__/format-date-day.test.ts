import { describe, it, expect } from 'vitest';
import { addDays, dayKey, isValidTimeZone, localToIso, minutesIntoDay } from '../format-date';

describe('isValidTimeZone', () => {
  it('accepts IANA names and rejects anything else', () => {
    expect(isValidTimeZone('Europe/Berlin')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });
});

describe('dayKey', () => {
  it('names the day in the app time zone, whatever the machine\'s zone is', () => {
    expect(dayKey(new Date('2026-12-15T22:59:59Z'))).toBe('2026-12-15');
    expect(dayKey(new Date('2026-12-15T23:00:00Z'))).toBe('2026-12-16'); // midnight in Berlin
    expect(dayKey(new Date('2026-07-15T21:59:59Z'))).toBe('2026-07-15');
    expect(dayKey(new Date('2026-07-15T22:00:00Z'))).toBe('2026-07-16'); // summer time
  });

  it('pads month and day', () => {
    expect(dayKey(new Date('2026-01-05T12:00:00Z'))).toBe('2026-01-05');
  });
});

describe('minutesIntoDay and localToIso', () => {
  it('count from midnight in the app time zone and convert back', () => {
    expect(minutesIntoDay(new Date('2026-12-16T10:30:00Z'))).toBe(11 * 60 + 30);
    expect(localToIso('2026-12-16', '11:30:00')).toBe('2026-12-16T10:30:00.000Z');
    expect(localToIso('2026-07-16', '11:30:00')).toBe('2026-07-16T09:30:00.000Z');
  });
});

describe('addDays', () => {
  it('moves across month, year and leap day without a time zone', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(addDays('2026-10-25', 0)).toBe('2026-10-25');
  });
});
