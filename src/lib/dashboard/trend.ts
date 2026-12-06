import type { DailyTotal } from '@/types/stats';

export type DailyKey = 'views' | 'watchlist' | 'replies';

const DAY_MS = 86_400_000;

/** `YYYY-MM-DD` as local midnight. */
function localDay(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d);
}

/** Whole days from `date` to `today` (0 = today; negative = in the future). */
function daysAgo(date: string, today: Date): number {
  const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((base.getTime() - localDay(date).getTime()) / DAY_MS);
}

/** The newest `n` recorded values, oldest first (for a sparkline). */
export function lastValues(daily: readonly DailyTotal[], key: DailyKey, n = 7): number[] {
  return daily.slice(-n).map((d) => d[key]);
}

/**
 * Change of the last 7 days against the 7 days before, in whole percent. Null unless both weeks have recorded days and the
 * earlier week is not 0 (a percentage of 0 means nothing).
 */
export function weekOverWeek(daily: readonly DailyTotal[], key: DailyKey, today: Date = new Date()): number | null {
  let current = 0;
  let previous = 0;
  let currentDays = 0;
  let previousDays = 0;
  for (const day of daily) {
    const age = daysAgo(day.date, today);
    if (age >= 0 && age < 7) {
      current += day[key];
      currentDays += 1;
    } else if (age >= 7 && age < 14) {
      previous += day[key];
      previousDays += 1;
    }
  }
  if (currentDays === 0 || previousDays === 0) return null;
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 100);
}

export interface WeekdayActivity {
  /** 0 = Monday … 6 = Sunday. */
  weekday: number;
  /** Average gain on this weekday over the recorded days; null when no recorded day falls on it. */
  average: number | null;
}

/** Views per weekday (Monday first) as the average over the recorded days of that weekday; `basisDays` = days the figures rest on. */
export function weekdayActivity(daily: readonly DailyTotal[], key: DailyKey = 'views'): { days: WeekdayActivity[]; basisDays: number } {
  const sums = new Array<number>(7).fill(0);
  const counts = new Array<number>(7).fill(0);
  for (const day of daily) {
    const weekday = (localDay(day.date).getDay() + 6) % 7;
    sums[weekday] += day[key];
    counts[weekday] += 1;
  }
  return {
    days: sums.map((sum, weekday) => ({ weekday, average: counts[weekday] > 0 ? sum / counts[weekday] : null })),
    basisDays: daily.length,
  };
}
