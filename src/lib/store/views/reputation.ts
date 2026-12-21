import { addDays, dayKey } from '@/lib/format-date';
import { dataset } from '../dataset';
import type { ReputationCurrent, ReputationValues } from '../history-datasets';
import type { Entry } from '../types';

/** One stored day of the account's reputation: the local day and the figures read on it. */
export interface ReputationDay {
  /** Local day, YYYY-MM-DD. */
  date: string;
  ratingCount?: number;
  averageRating?: number;
  followers?: number;
}

// Read side of the `reputation` dataset.

const toDay = (e: Entry<ReputationValues>): ReputationDay => ({
  date: e.at,
  ...(e.value.ratingCount !== undefined ? { ratingCount: e.value.ratingCount } : {}),
  ...(e.value.averageRating !== undefined ? { averageRating: e.value.averageRating } : {}),
  ...(e.value.followers !== undefined ? { followers: e.value.followers } : {}),
});

/** The entries of the last `days` days (today included), plus the latest earlier one as the window's starting value. */
export function reputationWindow(entries: readonly Entry<ReputationValues>[], days: number, now: Date): ReputationDay[] {
  const start = addDays(dayKey(now), -(days - 1));
  const sorted = [...entries].sort((a, b) => a.at.localeCompare(b.at)).map(toDay);
  const firstIn = sorted.findIndex(e => e.date >= start);
  if (firstIn === -1) return sorted.slice(-1);
  return sorted.slice(Math.max(0, firstIn - 1));
}

const KEYS = ['ratingCount', 'followers', 'averageRating'] as const;

/** One value per day of the window: the figures, and whether each day has a stored value of its own. */
export interface ReputationSeriesData {
  /** First covered day (`yyyy-mm-dd`); every array has one entry per day since then. */
  start: string;
  /** null on the days before the figure's first stored value. */
  ratingCount: (number | null)[];
  followers: (number | null)[];
  averageRating: (number | null)[];
  /** True on a day with a stored value; false days carry the latest earlier value across the gap (drawn dashed). */
  recorded: boolean[];
  recordedDays: number;
}

/**
 * One value per day of the last `days` days. A day without a stored value keeps the latest value before it; days
 * before a figure's first value are null (nothing is invented). null without any stored value.
 */
export function series(entries: readonly ReputationDay[], days: number, now: Date): ReputationSeriesData | null {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length === 0) return null;
  const current: Record<(typeof KEYS)[number], number | null> = { ratingCount: null, followers: null, averageRating: null };
  const start = addDays(dayKey(now), -(days - 1));
  const out: ReputationSeriesData = { start, ratingCount: [], followers: [], averageRating: [], recorded: [], recordedDays: 0 };
  let next = 0;
  for (let i = 0; i < days; i += 1) {
    const key = addDays(start, i);
    let recorded = false;
    while (next < sorted.length && sorted[next].date <= key) {
      const entry = sorted[next];
      for (const k of KEYS) if (typeof entry[k] === 'number') current[k] = entry[k];
      if (entry.date === key) recorded = true;
      next += 1;
    }
    out.ratingCount.push(current.ratingCount);
    out.followers.push(current.followers);
    out.averageRating.push(current.averageRating);
    out.recorded.push(recorded);
    if (recorded) out.recordedDays += 1;
  }
  return out;
}

/** The stored reputation of a workspace for the last `days` days. */
export function readReputation(ws: string, days: number, now: Date = new Date()): ReputationDay[] {
  const all = dataset<ReputationCurrent, ReputationValues>('reputation', ws).range('0000-01-01', '9999-12-31');
  return reputationWindow(all, days, now);
}

/** The gap-aware series of the last `days` days. */
export const readReputationSeries = (ws: string, days: number, now: Date = new Date()): ReputationSeriesData | null =>
  series(readReputation(ws, days, now), days, now);
