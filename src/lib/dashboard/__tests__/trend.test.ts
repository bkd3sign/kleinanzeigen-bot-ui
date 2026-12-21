import { describe, it, expect } from 'vitest';
import { hasTrend, lastValues, weekdayActivity, weekOverWeek } from '../trend';
import type { DailyTotal } from '@/types/stats';

const day = (date: string, views: number): DailyTotal => ({ date, views, watchlist: 0, replies: 0 });
const today = new Date(2026, 11, 14, 12); // Monday

describe('lastValues', () => {
  it('returns the newest n values, oldest first', () => {
    const daily = Array.from({ length: 10 }, (_, i) => day(`2026-12-${String(i + 1).padStart(2, '0')}`, i));
    expect(lastValues(daily, 'views', 3)).toEqual([7, 8, 9]);
    expect(lastValues([], 'views')).toEqual([]);
  });
});

describe('weekOverWeek', () => {
  it('compares the last 7 days with the 7 days before, in whole percent', () => {
    const daily = [day('2026-11-30', 10), day('2026-12-05', 10), day('2026-12-08', 15), day('2026-12-14', 15)];
    // this week: 12-08 … 12-14 = 30, week before: 12-01 … 12-07 = 10 (11-30 is older, 12-05 inside)
    expect(weekOverWeek(daily, 'views', today)).toBe(200);
  });

  it('is negative for a drop', () => {
    expect(weekOverWeek([day('2026-12-05', 20), day('2026-12-12', 15)], 'views', today)).toBe(-25);
  });

  it('is null unless both weeks have data', () => {
    expect(weekOverWeek([day('2026-12-12', 15)], 'views', today)).toBeNull();
    expect(weekOverWeek([day('2026-12-05', 15)], 'views', today)).toBeNull();
    expect(weekOverWeek([], 'views', today)).toBeNull();
  });

  it('is null when the earlier week is 0 and 0 when both are', () => {
    expect(weekOverWeek([day('2026-12-05', 0), day('2026-12-12', 4)], 'views', today)).toBeNull();
    expect(weekOverWeek([day('2026-12-05', 0), day('2026-12-12', 0)], 'views', today)).toBe(0);
  });
});

describe('weekdayActivity', () => {
  it('averages the gain per weekday over the recorded days (Monday first) and names the basis', () => {
    const daily = [10, 1, 6, 0, 0, 0, 0, 20].map((views, i) => day(`2026-12-${String(7 + i).padStart(2, '0')}`, views)); // Mon … next Mon
    const { days, basisDays } = weekdayActivity(daily);
    expect(basisDays).toBe(8);
    expect(days.map((d) => d.weekday)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(days[0].average).toBe(15);
    expect(days[2].average).toBe(6);
    expect(days[1].average).toBe(1);
    expect(days[6].average).toBe(0);
  });

  it('skips the day after a gap: its views are the growth of several days (Monday after a weekend off)', () => {
    // Fri 12-04 and Sat/Sun missed: Monday 12-07 carries three days of growth.
    const daily = [day('2026-11-30', 5), day('2026-12-01', 5), day('2026-12-02', 5), day('2026-12-03', 5), day('2026-12-04', 5), day('2026-12-07', 15), day('2026-12-08', 5)];
    const { days, basisDays } = weekdayActivity(daily);
    expect(days[0].average).toBe(5); // only 11-30; 12-07 is skipped
    expect(days[1].average).toBe(5);
    expect(basisDays).toBe(6);
    // Without the gap marker the Monday would average 10.
    expect(weekdayActivity([...daily.slice(0, 5), { ...daily[5], date: '2026-12-05' }, { ...daily[6], date: '2026-12-06' }]).basisDays).toBe(7);
  });

  it('keeps a day after a gap that carries no growth, and counts the watchlist stock on every day', () => {
    const daily = [day('2026-12-01', 5), day('2026-12-04', 0)];
    expect(weekdayActivity(daily).basisDays).toBe(2);
    const stock = [{ ...day('2026-12-01', 5), watchlist: 3 }, { ...day('2026-12-07', 9), watchlist: 4 }];
    expect(weekdayActivity(stock, 'watchlist').basisDays).toBe(2);
  });

  it('is all null without data', () => {
    const { days, basisDays } = weekdayActivity([]);
    expect(basisDays).toBe(0);
    expect(days.every((d) => d.average === null)).toBe(true);
  });
});

describe('hasTrend', () => {
  it('needs at least two stored days: one day is no trend, even with several non-zero figures', () => {
    expect(hasTrend({ recorded: [false, false, false] })).toBe(false);
    expect(hasTrend({ recorded: [false, true, false] })).toBe(false);
    expect(hasTrend({ recorded: [false, true, true] })).toBe(true);
  });

  it('counts stored days even when their values are zero', () => {
    expect(hasTrend({ recorded: [true, true] })).toBe(true);
  });
});
