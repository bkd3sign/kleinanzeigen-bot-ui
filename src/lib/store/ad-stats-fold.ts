import type { DailyTotal } from '@/types/stats';

// The one place that turns per-ad daily counters into per-day totals. Views and replies are cumulative counters
// on Kleinanzeigen, so a day's value is the gain since the ad's previous recorded day (a counter that dropped,
// e.g. after a repost, counts as 0). Watchlist entries are a stock: the sum over the ads recorded that day.
// An ad's first recorded day has no baseline and adds no gain; days where no ad has a baseline are left out.

/** The three counters of one ad on one day. */
export interface DayCounters {
  views: number;
  watchlist: number;
  replies: number;
}

/** Running state of a fold over days in ascending order. */
export interface FoldAcc {
  rows: Map<string, DailyTotal>;
  withBaseline: Set<string>;
  /** Views and replies of each ad on its last recorded day so far. */
  last: Map<string, [number, number]>;
}

export const newFold = (): FoldAcc => ({ rows: new Map(), withBaseline: new Set(), last: new Map() });

function row(acc: FoldAcc, date: string): DailyTotal {
  let r = acc.rows.get(date);
  if (!r) {
    r = { date, views: 0, watchlist: 0, replies: 0 };
    acc.rows.set(date, r);
  }
  return r;
}

/** Add one day (dates must come in ascending order). */
export function foldDay(acc: FoldAcc, date: string, ads: Record<string, DayCounters>): void {
  const day = row(acc, date);
  for (const [id, v] of Object.entries(ads)) {
    const views = v.views ?? 0;
    const replies = v.replies ?? 0;
    day.watchlist += v.watchlist ?? 0;
    const prev = acc.last.get(id);
    if (prev) {
      day.views += Math.max(0, views - prev[0]);
      day.replies += Math.max(0, replies - prev[1]);
      acc.withBaseline.add(date);
    }
    acc.last.set(id, [views, replies]);
  }
}

export function foldResult(acc: FoldAcc): DailyTotal[] {
  return [...acc.rows.values()].filter(d => acc.withBaseline.has(d.date)).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * What a closed month contributes without its days: the rows with baselines inside the month, each ad's first
 * recorded day (its gain depends on the previous month) and its last values (the baseline of the next month).
 */
export interface MonthSummary {
  rows: { date: string; views: number; watchlist: number; replies: number; base: boolean }[];
  first: Record<string, [string, number, number]>;
  last: Record<string, [number, number]>;
}

export function summarizeDays(days: { at: string; value: Record<string, DayCounters> }[]): MonthSummary {
  const acc = newFold();
  const first: MonthSummary['first'] = {};
  for (const d of days) {
    for (const [id, v] of Object.entries(d.value)) if (!(id in first)) first[id] = [d.at, v.views ?? 0, v.replies ?? 0];
    foldDay(acc, d.at, d.value);
  }
  return {
    rows: [...acc.rows.values()].sort((a, b) => a.date.localeCompare(b.date)).map(r => ({ ...r, base: acc.withBaseline.has(r.date) })),
    first,
    last: Object.fromEntries([...acc.last].map(([id, v]) => [id, v])),
  };
}

/** Same effect on `acc` as folding the month's days, for a month whose summary was stored. */
export function foldSummary(acc: FoldAcc, s: MonthSummary): void {
  for (const r of s.rows) {
    const day = row(acc, r.date);
    day.views += r.views;
    day.watchlist += r.watchlist;
    day.replies += r.replies;
    if (r.base) acc.withBaseline.add(r.date);
  }
  for (const [id, [date, views, replies]] of Object.entries(s.first)) {
    const prev = acc.last.get(id);
    if (!prev) continue;
    const day = row(acc, date);
    day.views += Math.max(0, views - prev[0]);
    day.replies += Math.max(0, replies - prev[1]);
    acc.withBaseline.add(date);
  }
  for (const [id, v] of Object.entries(s.last)) acc.last.set(id, v);
}

/** Whether a stored summary has the shape `foldSummary` needs. */
export function isMonthSummary(v: unknown): v is MonthSummary {
  const s = v as MonthSummary | null;
  return !!s && Array.isArray(s.rows) && typeof s.first === 'object' && s.first !== null && typeof s.last === 'object' && s.last !== null;
}
