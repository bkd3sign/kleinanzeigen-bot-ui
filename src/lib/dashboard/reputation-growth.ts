import { addDays, formatDayMonth, formatMonthShort, localDate } from '@/lib/format-date';
import type { ReputationSeriesData } from '@/lib/store/views/reputation';

// Figures derived from the `reputation/series` view: change over the window and new ones per period.

export const REPUTATION_RANGES = [30, 90, 365] as const;
export type ReputationRange = (typeof REPUTATION_RANGES)[number];

/** The `range` query value of the series view for a window of days. */
export const reputationRangeParam = (days: ReputationRange): '30d' | '90d' | '1y' => (days === 365 ? '1y' : days === 90 ? '90d' : '30d');

export interface ReputationPeriod {
  /** First day of the period, `yyyy-mm-dd`. */
  start: string;
  /** Tick and tooltip text: „ab 09.12.“ for a week, „Dez.“ for a month. */
  label: string;
  ratingCount: number;
  followers: number;
}

/** The covered days of a series, oldest first (`yyyy-mm-dd`). */
export const reputationDays = (series: Pick<ReputationSeriesData, 'start' | 'recorded'>): string[] =>
  series.recorded.map((_, i) => addDays(series.start, i));

/** Change over the window: last seen value minus the first seen one; 0 without a value. */
export function reputationDelta(values: readonly (number | null)[]): number {
  const seen = values.filter((v): v is number => v !== null);
  return seen.length ? seen[seen.length - 1] - seen[0] : 0;
}

/**
 * New reviews and followers per week (30 and 90 days, weeks ending today) or per month (a year). Growth is read
 * from stored values only: before a figure's first value there is nothing to count.
 */
export function reputationPeriods(series: ReputationSeriesData, days: ReputationRange): ReputationPeriod[] {
  const dates = reputationDays(series);
  const n = dates.length;
  const bounds: number[] = [];
  if (days === 365) {
    for (let i = 0; i < n; i += 1) {
      if (i === 0 || dates[i].slice(0, 7) !== dates[i - 1].slice(0, 7)) bounds.push(i);
    }
  } else {
    for (let end = n; end > 0; end -= 7) bounds.unshift(Math.max(0, end - 7));
  }
  const growth = (values: readonly (number | null)[], from: number, to: number): number => {
    const last = values[to];
    if (last === null) return 0;
    const before = values[Math.max(0, from - 1)] ?? values.slice(from, to + 1).find((v): v is number => v !== null) ?? last;
    return Math.max(0, last - before);
  };
  return bounds.map((from, b) => {
    const to = (b + 1 < bounds.length ? bounds[b + 1] : n) - 1;
    const start = localDate(dates[from]);
    return {
      start: dates[from],
      label: days === 365 ? formatMonthShort(start) : `ab ${formatDayMonth(start)}`,
      ratingCount: growth(series.ratingCount, from, to),
      followers: growth(series.followers, from, to),
    };
  });
}
