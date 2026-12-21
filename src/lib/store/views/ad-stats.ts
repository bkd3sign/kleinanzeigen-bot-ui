import { mergedFrom } from '@/lib/dashboard/trend';
import { addDays, dayKey } from '@/lib/format-date';
import type { AdChainRound, AdChainRow, DailyTotal } from '@/types/stats';
import { chainIndex, type AdEvent } from '../ad-stats-chains';
import { foldDay, foldResult, foldSummary, isMonthSummary, newFold } from '../ad-stats-fold';
import { DAY_KEY, dayEntryOf, type AdRound, type CurrentDoc, type DayEntry, type DayValues } from '../ad-stats-dataset';
import { dataset } from '../dataset';
import type { Entry } from '../types';

// Read side of the `ad-stats` dataset: month files, summaries of closed months and `current.json`.

/** The values of one ad on one day, as the history readers hand them out. */
export interface HistoryValues {
  views: number;
  watchlist: number;
  replies: number;
  state: string;
  expires_at: string | null;
}

const stats = (ws: string) => dataset<CurrentDoc, DayEntry>('ad-stats', ws);

/** Whether a sync (or a migration) ever stored stats for the workspace. */
export const hasStats = (ws: string): boolean => stats(ws).read() !== null;

const monthOf = (day: string) => day.slice(0, 7);

const plain = (v: DayValues): HistoryValues => ({ views: v.views, watchlist: v.watchlist, replies: v.replies, state: v.state, expires_at: v.expires_at });

/** The day `current.json` stands for, as a month entry; null when it holds no values or the day is already in its month file. */
function currentDay(cur: CurrentDoc | null): Entry<DayEntry> | null {
  if (!cur?.day || cur.flushed_day === cur.day) return null;
  const value = dayEntryOf(cur);
  return Object.keys(value).length > 0 ? { at: cur.day, value } : null;
}

/** Every stored day in ascending order; the day of `current.json` replaces its month-file copy. */
export function statsDays(ws: string): Entry<DayEntry>[] {
  const ds = stats(ws);
  const today = currentDay(ds.read());
  const out: Entry<DayEntry>[] = [];
  for (const month of ds.months()) for (const e of ds.entriesOf(month)) if (e.at !== today?.at) out.push(e);
  if (today) out.push(today);
  return out;
}

/** Per-day totals over all ads (the data of `GET /api/stats` `daily`). Closed months are read from their summaries. */
export function dailyTotals(ws: string): DailyTotal[] {
  const ds = stats(ws);
  const today = currentDay(ds.read());
  const months = ds.months();
  const open = [months[months.length - 1], today && monthOf(today.at)].filter((m): m is string => !!m).sort().pop();
  const acc = newFold();
  for (const month of months) {
    const summary = month < (open ?? '') ? ds.summaryOf(month) : null;
    if (isMonthSummary(summary)) {
      foldSummary(acc, summary);
      continue;
    }
    for (const e of ds.entriesOf(month)) if (e.at !== today?.at) foldDay(acc, e.at, e.value);
  }
  if (today) foldDay(acc, today.at, today.value);
  return foldResult(acc);
}

/** Daily values of every ad that has any, by id and day. Reads all months: for callers that need one ad's whole history. */
export function adHistory(ws: string): Map<string, Record<string, HistoryValues>> {
  const out = new Map<string, Record<string, HistoryValues>>();
  for (const e of statsDays(ws)) {
    for (const [id, v] of Object.entries(e.value)) {
      const h = out.get(id) ?? {};
      h[e.at] = plain(v);
      out.set(id, h);
    }
  }
  return out;
}

/** The last `perAd` recorded days of the given ads, reading months from the newest backwards only as far as needed. */
export function recentHistory(ws: string, ids: readonly string[], perAd: number): Map<string, Record<string, HistoryValues>> {
  const ds = stats(ws);
  const today = currentDay(ds.read());
  const out = new Map<string, Record<string, HistoryValues>>();
  const wanted = new Set(ids);
  const missing = new Set(ids);
  const take = (e: Entry<DayEntry>) => {
    for (const [id, v] of Object.entries(e.value)) {
      if (!wanted.has(id)) continue;
      const h = out.get(id) ?? {};
      if (Object.keys(h).length >= perAd) continue;
      h[e.at] = plain(v);
      out.set(id, h);
      if (Object.keys(h).length >= perAd) missing.delete(id);
    }
  };
  if (today) take(today);
  const months = ds.months();
  // A closed month's summary lists the ads it holds: months without the missing ads are not read at all, and an ad
  // with nothing recorded in any earlier month is done. Months without a summary may hold anything.
  const holds = months.map((m) => {
    const s = m < (months[months.length - 1] ?? '') ? ds.summaryOf(m) : null;
    return isMonthSummary(s) ? new Set(Object.keys(s.last)) : null;
  });
  const earlier = (i: number, id: string) => holds.slice(0, i).some((h) => h === null || h.has(id));
  for (let i = months.length - 1; i >= 0 && missing.size > 0; i--) {
    for (const id of missing) if (!earlier(i + 1, id)) missing.delete(id);
    if (![...missing].some((id) => holds[i] === null || holds[i]!.has(id))) continue;
    for (const e of [...ds.entriesOf(months[i])].reverse()) if (e.at !== today?.at) take(e);
  }
  return out;
}

/** First and last recorded day of one ad with its values on the last one; null when it was never recorded. */
export function adSpan(ws: string, id: string): { first: string; last: string; lastValues: HistoryValues } | null {
  const ds = stats(ws);
  const today = currentDay(ds.read());
  const months = ds.months();
  let first: string | null = null;
  for (const month of months) {
    const hit = ds.entriesOf(month).find(e => e.at !== today?.at && id in e.value);
    if (hit) {
      first = hit.at;
      break;
    }
  }
  let last: { at: string; v: DayValues } | null = today && id in today.value ? { at: today.at, v: today.value[id] } : null;
  for (let i = months.length - 1; i >= 0 && !last; i--) {
    for (const e of [...ds.entriesOf(months[i])].reverse()) {
      if (e.at !== today?.at && id in e.value) {
        last = { at: e.at, v: e.value[id] };
        break;
      }
    }
  }
  if (!last) return null;
  return { first: first && first < last.at ? first : last.at, last: last.at, lastValues: plain(last.v) };
}

export const loadEvents = (ws: string): AdEvent[] => dataset<AdEvent[]>('ad-stats-events', ws).read() ?? [];
export const loadRounds = (ws: string): AdRound[] => dataset<AdRound[]>('ad-rounds', ws).read() ?? [];

/** One id of a repost chain: its own counters (each id counts from 0). */
export interface ChainSegment {
  id: number;
  round: number;
  start: string | null;
  end: string | null;
  views: number;
  watchlist: number;
  replies: number;
}

/** An ad over all its reposts: the ids in repost order, the repost count and the figures per id and in total. */
export interface AdChain {
  chain: number;
  ids: number[];
  reposts: number;
  title: string;
  segments: ChainSegment[];
  totals: { views: number; watchlist: number; replies: number };
}

/**
 * Every ad grouped by its repost chain. A segment shows what the daily values still have for the id, and otherwise
 * the figures of its closed round; an id without a known mapping stays a chain of its own.
 */
export function adChains(ws: string): AdChain[] {
  const cur = stats(ws).read();
  const events = loadEvents(ws);
  const index = chainIndex(events);
  const rounds = new Map(loadRounds(ws).map(r => [r.id, r]));

  const spans = new Map<string, { first: string; last: string; lastValues: HistoryValues }>();
  for (const e of statsDays(ws)) {
    for (const [id, v] of Object.entries(e.value)) {
      const prev = spans.get(id);
      spans.set(id, { first: prev?.first ?? e.at, last: e.at, lastValues: plain(v) });
    }
  }

  const ids = new Set<number>([...Object.keys(cur?.ads ?? {}).map(Number), ...[...spans.keys()].map(Number), ...rounds.keys()]);
  for (const e of events) {
    ids.add(e.from);
    ids.add(e.to);
  }
  const chains = new Map<number, number[]>();
  for (const id of ids) chains.set(index.chainOf(id), []);
  for (const chain of chains.keys()) chains.set(chain, index.idsOf(chain).filter(id => ids.has(id)));

  return [...chains].map(([chain, members]) => {
    const segments = members.map((id): ChainSegment => {
      const span = spans.get(String(id));
      const round = rounds.get(id);
      const figures = span?.lastValues ?? round ?? { views: 0, watchlist: 0, replies: 0 };
      return {
        id,
        round: index.roundOf(id),
        start: span?.first ?? round?.start ?? null,
        end: span?.last ?? round?.end ?? null,
        views: figures.views ?? 0,
        watchlist: figures.watchlist ?? 0,
        replies: figures.replies ?? 0,
      };
    });
    const latest = cur?.ads[String(members[members.length - 1])];
    return {
      chain,
      ids: members,
      reposts: members.length - 1,
      title: latest?.last_title ?? latest?.current?.title ?? '',
      segments,
      totals: segments.reduce((t, s) => ({ views: t.views + s.views, watchlist: t.watchlist + s.watchlist, replies: t.replies + s.replies }), { views: 0, watchlist: 0, replies: 0 }),
    };
  });
}

/**
 * The ads the stats table shows beyond the online list: chains that were reposted (their online id carries the
 * count and the totals) and ads that are gone for good (last title, `deleted`). Plain online ads have no row.
 */
export function chainRows(ws: string): AdChainRow[] {
  const cur = stats(ws).read();
  const rows: AdChainRow[] = [];
  for (const chain of adChains(ws)) {
    const isOnline = (id: number) => {
      const ad = cur?.ads[String(id)];
      return !!ad && !ad.deleted_at;
    };
    const online = chain.ids.some(isOnline);
    if (online ? chain.reposts === 0 : chain.title === '') continue;
    rows.push({
      id: String(chain.ids[chain.ids.length - 1]),
      ids: chain.ids.map(String),
      title: chain.title,
      deleted: !online,
      reposts: chain.reposts,
      rounds: chain.segments.map((s, i): AdChainRound => {
        const open = isOnline(s.id);
        return { index: i + 1, from: s.start, to: open ? null : s.end, online: open, views: s.views, watchlist: s.watchlist, replies: s.replies };
      }),
      ...chain.totals,
    });
  }
  return rows;
}

/** The day values of one ad followed across its reposts, and the days it was published again. */
export interface ChainHistory {
  /** Day → each id's own counters (every id counts from 0); on a day two ids share, the newer round's values stand. */
  history: Record<string, HistoryValues>;
  /** Days (`yyyy-mm-dd`) of the reposts inside the chain, ascending. */
  reposts: string[];
}

/** An id without a known mapping is a chain of its own: its history is its own days and has no repost day. */
export function chainHistory(ws: string, id: string): ChainHistory {
  const events = loadEvents(ws);
  const index = chainIndex(events);
  const numeric = Number(id);
  const members = Number.isInteger(numeric) ? index.idsOf(index.chainOf(numeric)).map(String) : [id];
  if (!members.includes(id)) members.push(id);
  // Oldest round first, so on a shared day the newest round's values are the ones that stay
  members.sort((a, b) => index.roundOf(Number(a)) - index.roundOf(Number(b)) || Number(a) - Number(b));
  const all = adHistory(ws);
  const merged: Record<string, HistoryValues> = {};
  for (const member of members) Object.assign(merged, all.get(member));
  const history: Record<string, HistoryValues> = {};
  for (const day of Object.keys(merged).sort()) history[day] = merged[day];
  const own = new Set(members);
  const days = events
    .filter(e => e.from !== e.to && own.has(String(e.from)) && own.has(String(e.to)))
    .map(e => (DAY_KEY.test(e.at) ? e.at : dayKey(new Date(e.at))));
  return { history, reposts: [...new Set(days)].sort() };
}

/** The last `days` days of the account's daily totals, one value per day. */
export interface DailySeries {
  /** First covered day (`yyyy-mm-dd`); the arrays have one entry per day since then. */
  start: string;
  views: number[];
  watchlist: number[];
  replies: number[];
  totalViews: number;
  totalWatchlist: number;
  totalReplies: number;
  /** Whether the day has a stored value; a missed day stays empty (zero) and is never estimated. */
  recorded: boolean[];
  /** Growth over missed days lands on the first day after the gap: the first missed day it covers, else null. */
  mergedFrom: (string | null)[];
}

/**
 * `days` days ending with the day of `now`. Views and replies are gains since an ad's previous recorded day, so the
 * day after a gap carries the growth of the missed days and says so in `mergedFrom`; the missed days stay empty.
 */
export function dailySeries(daily: readonly DailyTotal[], days: number, now: Date): DailySeries {
  const index = new Map(daily.map((d, i) => [d.date, i]));
  const last = dayKey(now);
  const start = addDays(last, -(days - 1));
  const series: DailySeries = { start, views: [], watchlist: [], replies: [], totalViews: 0, totalWatchlist: 0, totalReplies: 0, recorded: [], mergedFrom: [] };
  for (let i = 0; i < days; i += 1) {
    const date = addDays(start, i);
    const at = index.get(date);
    const row = at === undefined ? undefined : daily[at];
    const prev = at === undefined || at === 0 ? undefined : daily[at - 1];
    const merged = row ? mergedFrom(prev, row) : null;
    series.views.push(row?.views ?? 0);
    series.watchlist.push(row?.watchlist ?? 0);
    series.replies.push(row?.replies ?? 0);
    series.recorded.push(row !== undefined);
    series.mergedFrom.push(merged);
  }
  series.totalViews = series.views.reduce((a, b) => a + b, 0);
  series.totalWatchlist = series.watchlist.reduce((a, b) => a + b, 0);
  series.totalReplies = series.replies.reduce((a, b) => a + b, 0);
  return series;
}
