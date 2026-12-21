import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { localToIso, dayKey } from '@/lib/format-date';
import type { AdStatsEntry } from '@/types/stats';
import { chainIndex, type AdEvent } from './ad-stats-chains';
import { summarizeDays } from './ad-stats-fold';
import { botDir } from './file';
import { readLegacyText } from './legacy-read';
import { LegacyNewerError, type DatasetEntry, type Entry, type LegacySource, type MonthCodec } from './types';

// The `ad-stats` dataset (history per day and ad, one month per file), its repost events and the closing state
// of every ad round, together with the readers of the files they replaced.

/** One ad on one day. `at`: minutes after local midnight of the sync that last wrote the day (absent for migrated days). */
export interface DayValues {
  views: number;
  watchlist: number;
  replies: number;
  state: string;
  expires_at: string | null;
  at?: number;
}

/** What one entry of a month holds: the day's values by ad id. */
export type DayEntry = Record<string, DayValues>;

/** An ad as `current.json` keeps it: the last synced state plus what the sync does not own. */
export interface CurrentAd {
  current: AdStatsEntry;
  /** Last non-empty title; stays when the ad is gone. */
  last_title?: string;
  /** Set when a sync no longer lists the ad (or a delete run confirmed it); daily values stay. */
  deleted_at?: string;
  /** Day of the values in `current` when it differs from the document's day (a gone ad keeps its last values). */
  seen_day?: string;
}

/** `ad-stats/current.json`: the state of the last sync. Its day goes into the month file once it is over. */
export interface CurrentDoc {
  last_updated: string;
  /** Day (app time zone; UTC for migrated data) of the values in `ads`; `''` before the first sync. */
  day: string;
  /** Minutes after local midnight of the sync that wrote `ads`. */
  at?: number;
  /** The day is already in its month file. */
  flushed_day?: string;
  ads: Record<string, CurrentAd>;
}

/** Closing state of one ad id: written when it is reposted or disappears. */
export interface AdRound {
  id: number;
  chain: number;
  start: string | null;
  end: string | null;
  views?: number;
  watchlist?: number;
  replies?: number;
}

export const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

const looseObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const currentSchema = z.custom<CurrentDoc>(v => looseObject(v) && typeof v.last_updated === 'string' && typeof v.day === 'string' && looseObject(v.ads));

const eventSchema = z.object({ at: z.string(), from: z.number(), to: z.number(), round: z.number() });
const eventsSchema = z.array(eventSchema);

const roundSchema = z.object({
  id: z.number(),
  chain: z.number(),
  start: z.string().nullable(),
  end: z.string().nullable(),
  views: z.number().optional(),
  watchlist: z.number().optional(),
  replies: z.number().optional(),
});
const roundsSchema = z.array(roundSchema);

// ─── Month file (format B: one array per value, field names and ids once) ─────

const FIELDS = ['views', 'watchlist', 'replies', 'state', 'expires_at', 'at'] as const;

interface MonthDoc {
  name?: string;
  version: number;
  month?: string;
  days: string[];
  ads: Record<string, Record<(typeof FIELDS)[number], (number | string | null)[]>>;
}

/** An ad that has no value on a day holds `null` in every array there; a missing expiry is stored as `''`. */
export const adStatsCodec: MonthCodec<DayEntry> = {
  encodeMonth(entries, meta) {
    const days = entries.map(e => e.at);
    const ids = new Set<string>();
    for (const e of entries) for (const id of Object.keys(e.value)) ids.add(id);
    const ads: MonthDoc['ads'] = {};
    for (const id of ids) {
      const cols = Object.fromEntries(FIELDS.map(f => [f, new Array<number | string | null>(days.length).fill(null)])) as MonthDoc['ads'][string];
      entries.forEach((e, i) => {
        const v = e.value[id];
        if (!v) return;
        cols.views[i] = v.views;
        cols.watchlist[i] = v.watchlist;
        cols.replies[i] = v.replies;
        cols.state[i] = v.state;
        cols.expires_at[i] = v.expires_at ?? '';
        cols.at[i] = v.at ?? null;
      });
      ads[id] = cols;
    }
    return { ...meta, days, ads };
  },

  decodeMonth(raw) {
    const doc = raw as MonthDoc;
    if (!Array.isArray(doc.days) || !looseObject(doc.ads)) throw new Error('not a month file of the ad history');
    return doc.days.map((at, i): Entry<DayEntry> => {
      const value: DayEntry = {};
      for (const [id, cols] of Object.entries(doc.ads)) {
        const views = cols.views?.[i];
        if (views === null || views === undefined) continue;
        const at_ = cols.at?.[i];
        value[id] = {
          views: views as number,
          watchlist: cols.watchlist[i] as number,
          replies: cols.replies[i] as number,
          state: cols.state[i] as string,
          expires_at: cols.expires_at[i] === '' || cols.expires_at[i] === null ? null : (cols.expires_at[i] as string),
          ...(typeof at_ === 'number' ? { at: at_ } : {}),
        };
      }
      return { at, value };
    });
  },
};

/** The values of the day `current.json` stands for: every ad whose last values belong to that day. */
export function dayEntryOf(cur: CurrentDoc): DayEntry {
  const out: DayEntry = {};
  for (const [id, ad] of Object.entries(cur.ads)) {
    if (!ad.current || (ad.seen_day ?? cur.day) !== cur.day) continue;
    const c = ad.current;
    out[id] = {
      views: c.views ?? 0,
      watchlist: c.watchlist ?? 0,
      replies: c.replies ?? 0,
      state: c.state ?? 'unknown',
      expires_at: c.expires_at ?? null,
      ...(cur.at !== undefined ? { at: cur.at } : {}),
    };
  }
  return out;
}

// ─── Legacy `.ad-stats.json` ──────────────────────────────────────────────────

const LEGACY_FILE = '.ad-stats.json';

type LegacyRecord = Record<string, unknown> & { current?: AdStatsEntry; history?: unknown };
export interface LegacyStats {
  last_updated?: string;
  ads: Record<string, LegacyRecord>;
  quota?: unknown;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Daily values of one legacy record, by day; the first versions kept an array with a timestamp each. */
function legacyDays(history: unknown): Record<string, DayValues> {
  const out: Record<string, DayValues> = {};
  const add = (day: string, e: Record<string, unknown>) => {
    if (!DAY_KEY.test(day)) return;
    out[day] = {
      views: num(e.views),
      watchlist: num(e.watchlist),
      replies: num(e.replies),
      state: typeof e.state === 'string' ? e.state : 'unknown',
      expires_at: typeof e.expires_at === 'string' ? e.expires_at : null,
    };
  };
  if (Array.isArray(history)) {
    for (const e of history) if (looseObject(e)) add(typeof e.at === 'string' ? e.at.split('T')[0] : '', e);
  } else if (looseObject(history)) {
    for (const [day, e] of Object.entries(history)) if (looseObject(e)) add(day, e);
  }
  return out;
}

/** The parsed `.ad-stats.json`; null without the file, a throw when it is broken or from a newer version. */
export function readLegacyStats(ws: string): LegacyStats | null {
  const text = readLegacyText(ws, LEGACY_FILE);
  if (text === null) return null;
  const raw = JSON.parse(text) as unknown;
  if (!looseObject(raw)) throw new Error('not an object');
  if (typeof raw.schema_version === 'number' && raw.schema_version > 1) throw new LegacyNewerError();
  const ads = raw.ads === undefined ? {} : raw.ads;
  if (!looseObject(ads)) throw new Error('ads is not an object');
  return { last_updated: typeof raw.last_updated === 'string' ? raw.last_updated : undefined, ads: ads as LegacyStats['ads'], quota: raw.quota };
}

const hasCurrent = (rec: unknown): rec is LegacyRecord & { current: AdStatsEntry } => looseObject(rec) && looseObject(rec.current);

const adStatsLegacy: LegacySource = {
  file: LEGACY_FILE,
  read: readLegacyStats,
  toTarget(raw) {
    const stats = raw as LegacyStats;
    const days = new Map<string, DayEntry>();
    const ads: Record<string, CurrentAd> = {};
    for (const [id, rec] of Object.entries(stats.ads)) {
      if (!looseObject(rec)) continue;
      for (const [day, v] of Object.entries(legacyDays(rec.history))) days.set(day, { ...days.get(day), [id]: v });
      if (!hasCurrent(rec)) continue;
      // Price recommendations and the quota have their own datasets.
      const { history: _history, price_suggestion: _price, ...rest } = rec;
      const title = typeof rec.current.title === 'string' ? rec.current.title : '';
      ads[id] = { ...(rest as unknown as CurrentAd), ...(title ? { last_title: title } : {}) };
    }
    const stamp = stats.last_updated ?? '';
    // Legacy day keys are UTC dates of the sync time: they stay as they are.
    const day = DAY_KEY.test(stamp.slice(0, 10)) ? stamp.slice(0, 10) : '';
    const current: CurrentDoc = {
      last_updated: stamp,
      day,
      // The stored history of that day is what the app wrote: it is not replaced by the current values.
      ...(day && days.has(day) ? { flushed_day: day } : {}),
      ads,
    };
    return { current, entries: [...days].map(([at, value]) => ({ at, value })) };
  },
  count(raw) {
    let n = 0;
    for (const rec of Object.values((raw as LegacyStats).ads)) {
      if (!looseObject(rec)) continue;
      n += Object.keys(legacyDays(rec.history)).length + (hasCurrent(rec) ? 1 : 0);
    }
    return n;
  },
  countTarget(target) {
    const t = target as { current: CurrentDoc; entries: Entry<DayEntry>[] };
    return Object.keys(t.current.ads).length + t.entries.reduce((sum, e) => sum + Object.keys(e.value).length, 0);
  },
};

// ─── Reposts found in the bot log ─────────────────────────────────────────────

const RENAME_LINE = /(?:Lokale Pfadumbenennung|Local path renaming) \(ID (\d+) -> ID (\d+)/;
const LOG_STAMP = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/;
const BOT_LOG = 'kleinanzeigen-bot.log';

/** Rename lines of one log: every repost the bot reported, with the time of its line. */
function renamesIn(file: string): { at: string; from: number; to: number }[] {
  let text: string | null;
  let fallback: string;
  try {
    text = readLegacyText(path.dirname(file), path.basename(file));
    fallback = fs.statSync(file).mtime.toISOString();
  } catch {
    return [];
  }
  if (text === null) return [];
  const out: { at: string; from: number; to: number }[] = [];
  for (const line of text.split('\n')) {
    const m = RENAME_LINE.exec(line);
    if (!m) continue;
    const stamp = LOG_STAMP.exec(line);
    out.push({ at: stamp ? localToIso(stamp[1], stamp[2]) : fallback, from: Number(m[1]), to: Number(m[2]) });
  }
  return out;
}

interface LegacyRenames {
  events: AdEvent[];
  rounds: AdRound[];
}

/**
 * Reposts of the ads this workspace's history knows: the mappings of every surviving bot log (the shared one and the
 * workspace's own), restricted to chains that touch an ad of the legacy stats. Round figures come from the legacy
 * history where it still has the old id; otherwise the round is stored without them.
 */
function legacyRenames(ws: string): LegacyRenames | null {
  const logs = new Set([path.join(botDir(), BOT_LOG), path.join(ws, BOT_LOG)]);
  const seen = new Set<string>();
  const mappings = [...logs]
    .flatMap(renamesIn)
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
    .filter(m => {
      const key = `${m.from}>${m.to}`;
      return m.from !== m.to && !seen.has(key) && !!seen.add(key);
    });
  if (mappings.length === 0) return null;

  let stats: LegacyStats | null = null;
  try {
    stats = readLegacyStats(ws);
  } catch {
    stats = null;
  }
  const known = new Set(Object.keys(stats?.ads ?? {}).map(Number));
  const group = chainIndex(mappings.map(m => ({ ...m, round: 0 })));
  const ownedChains = new Set([...known].map(id => group.chainOf(id)));
  const owned = mappings.filter(m => ownedChains.has(group.chainOf(m.from)));
  if (owned.length === 0) return null;

  const events: AdEvent[] = [];
  const rounds: AdRound[] = [];
  for (const m of owned) {
    const index = chainIndex(events);
    events.push({ at: m.at, from: m.from, to: m.to, round: index.roundOf(m.from) + 1 });
    const chain = chainIndex(events).chainOf(m.from);
    if (rounds.some(r => r.id === m.from)) continue;
    const days = legacyDays((stats?.ads[String(m.from)] as LegacyRecord | undefined)?.history);
    const keys = Object.keys(days).sort();
    const last = keys.length ? days[keys[keys.length - 1]] : null;
    rounds.push(
      last
        ? { id: m.from, chain, start: keys[0], end: keys[keys.length - 1], views: last.views, watchlist: last.watchlist, replies: last.replies }
        : { id: m.from, chain, start: null, end: dayKey(new Date(m.at)) },
    );
  }
  return { events, rounds };
}

const renameSource = (pick: (r: LegacyRenames) => unknown[]): LegacySource => ({
  file: BOT_LOG,
  read: ws => legacyRenames(ws),
  toTarget: raw => pick(raw as LegacyRenames),
  count: raw => pick(raw as LegacyRenames).length,
  countTarget: target => (target as unknown[]).length,
});

/** `ad-stats` (history by month + current state), its repost events and the rounds closed so far. */
export const AD_STATS_DATASETS: DatasetEntry<unknown>[] = [
  {
    name: 'ad-stats',
    history: true,
    scope: 'user',
    group: 'ads',
    schema: currentSchema,
    version: 1,
    read: 'users',
    mode: 0o600,
    partition: 'month',
    codec: adStatsCodec,
    summarize: (_month, entries) => summarizeDays(entries as Entry<DayEntry>[]),
    legacy: adStatsLegacy,
  },
  {
    name: 'ad-stats-events',
    history: true,
    scope: 'user',
    group: 'fixed',
    file: path.join('ad-stats', 'events.json'),
    schema: eventsSchema,
    version: 1,
    read: 'users',
    mode: 0o600,
    legacy: renameSource(r => r.events),
  },
  {
    name: 'ad-rounds',
    history: true,
    scope: 'user',
    group: 'fixed',
    schema: roundsSchema,
    version: 1,
    read: 'users',
    mode: 0o600,
    legacy: renameSource(r => r.rounds),
  },
];
