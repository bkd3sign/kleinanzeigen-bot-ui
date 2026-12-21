import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { dayKey } from '@/lib/format-date';
import type { PriceSuggestion, StatsQuota } from '@/types/stats';
import { DAY_KEY, readLegacyStats } from './ad-stats-dataset';
import { readLegacyText } from './legacy-read';
import type { DatasetEntry, LegacySource } from './types';

// Datasets of what the app records about the Kleinanzeigen account over time: reputation, quota, price
// recommendations, message counts and finished bot runs. Month files hold one entry per day (runs: one per run),
// `current.json` the latest state. Only values are kept, never identity data or buyer content.

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf-8');
  } catch {
    return null;
  }
}

/** Parsed `value` of the `ad-stats` dataset's `current.json`; null when absent or unusable. */
function readStatsCurrent(ws: string): Record<string, unknown> | null {
  const text = readText(path.join(ws, '.data', 'ad-stats', 'current.json'));
  if (text === null) return null;
  try {
    const doc: unknown = JSON.parse(text);
    return isObject(doc) && isObject(doc.value) ? doc.value : null;
  } catch {
    return null;
  }
}

const utcDay = (iso: unknown): string | null => (typeof iso === 'string' && DAY_KEY.test(iso.slice(0, 10)) ? iso.slice(0, 10) : null);

// ─── Reputation ───────────────────────────────────────────────────────────────

/** The figures of the account's profile on one day. */
export interface ReputationValues {
  ratingCount?: number;
  averageRating?: number;
  followers?: number;
  totalAds?: number;
  onlineAds?: number;
  replySpeed?: string;
  badges?: { name: string; level: number; value?: string }[];
}

/** `reputation/current.json`: the latest figures with the moment they were read. */
export type ReputationCurrent = ReputationValues & { at: string };

const reputationCurrentSchema = z.custom<ReputationCurrent>(v => isObject(v) && typeof v.at === 'string');

/** The known figures of a raw object; anything else is dropped. */
export function reputationValues(raw: Record<string, unknown>): ReputationValues {
  const out: ReputationValues = {};
  for (const key of ['ratingCount', 'averageRating', 'followers', 'totalAds', 'onlineAds'] as const) {
    if (isNum(raw[key])) out[key] = raw[key];
  }
  if (typeof raw.replySpeed === 'string') out.replySpeed = raw.replySpeed;
  if (Array.isArray(raw.badges)) {
    const badges = raw.badges.flatMap(b => (isObject(b) && typeof b.name === 'string' && isNum(b.level) ? [{ name: b.name, level: b.level, ...(typeof b.value === 'string' ? { value: b.value } : {}) }] : []));
    if (badges.length > 0) out.badges = badges;
  }
  return out;
}

/** Whether a record holds at least one of the three figures the history is about. */
export const hasReputationFigure = (v: ReputationValues): boolean => v.ratingCount !== undefined || v.averageRating !== undefined || v.followers !== undefined;

interface ReputationLegacy {
  days: { date: string; at: string; values: ReputationValues }[];
}

/**
 * Earlier days from `.reputation-history.json` (one entry per day, date keyed) plus the day of the cached profile when
 * the history does not cover it. Nothing of the cache's identity fields is taken over.
 */
function readReputationLegacy(ws: string): ReputationLegacy | null {
  const byDay = new Map<string, { at: string; values: ReputationValues }>();
  let seen = false;
  const text = readLegacyText(ws, '.reputation-history.json');
  if (text !== null) {
    seen = true;
    const raw: unknown = JSON.parse(text);
    if (!Array.isArray(raw)) throw new Error('not an array');
    for (const item of raw) {
      if (!isObject(item) || typeof item.date !== 'string' || !DAY_KEY.test(item.date)) continue;
      const values = reputationValues(item);
      if (Object.keys(values).length > 0) byDay.set(item.date, { at: item.date, values });
    }
  }
  const cache = readLegacyText(ws, path.join('.temp', 'ka-profile.json'));
  if (cache !== null) {
    try {
      const doc: unknown = JSON.parse(cache);
      const profile = isObject(doc) && isObject(doc.value) ? doc.value : isObject(doc) ? doc : null;
      const fetched = profile && typeof profile.fetchedAt === 'string' ? new Date(profile.fetchedAt) : null;
      if (profile && fetched && !Number.isNaN(fetched.getTime())) {
        const values = reputationValues(profile);
        const day = dayKey(fetched);
        if (hasReputationFigure(values) && !byDay.has(day)) {
          byDay.set(day, { at: fetched.toISOString(), values });
          seen = true;
        }
      }
    } catch {
      // an unusable cache only means there is no first entry from it
    }
  }
  if (!seen) return null;
  return { days: [...byDay].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, v]) => ({ date, ...v })) };
}

const reputationLegacy: LegacySource = {
  file: '.reputation-history.json',
  read: readReputationLegacy,
  toTarget(raw) {
    const { days } = raw as ReputationLegacy;
    const last = days[days.length - 1];
    return {
      ...(last ? { current: { at: last.at, ...last.values } } : {}),
      entries: days.map(d => ({ at: d.date, value: d.values })),
    };
  },
  count: raw => (raw as ReputationLegacy).days.length,
  countTarget: target => (target as { entries: unknown[] }).entries.length,
};

// ─── Quota ────────────────────────────────────────────────────────────────────

/** One entry of `quota`: the buckets as they stood on that day. */
export interface QuotaDay {
  buckets: StatsQuota['buckets'];
}

const isQuota = (v: unknown): v is StatsQuota =>
  isObject(v) && typeof v.fetched_at === 'string' && Array.isArray(v.buckets) && v.buckets.every(b => isObject(b) && typeof b.bucket === 'string' && isNum(b.newAds));

const quotaSchema = z.custom<StatsQuota>(isQuota);

/** The quota in the `ad-stats` dataset's current file, else in `.ad-stats.json` (the dataset file is preferred when both hold one). */
function readQuotaLegacy(ws: string): StatsQuota | null {
  const fromState = readStatsCurrent(ws)?.quota;
  if (isQuota(fromState)) return fromState;
  const legacy = readLegacyStats(ws);
  return isQuota(legacy?.quota) ? legacy.quota : null;
}

const quotaLegacy: LegacySource = {
  file: '.ad-stats.json',
  read: readQuotaLegacy,
  toTarget(raw) {
    const quota = raw as StatsQuota;
    // Legacy day keys are UTC dates, as in the old stats file
    const day = utcDay(quota.fetched_at);
    return { current: quota, entries: day ? [{ at: day, value: { buckets: quota.buckets } }] : [] };
  },
  count: () => 1,
  countTarget: target => ((target as { current?: unknown }).current ? 1 : 0),
};

// ─── Price recommendations ────────────────────────────────────────────────────

/** The figures of a recommendation that count as a change. */
export type PriceFigures = Pick<PriceSuggestion, 'recommended' | 'min' | 'max' | 'offers'>;

/** One entry of `price-suggestions`: the ads whose recommendation changed that day, by ad id. */
export type PriceDay = Record<string, PriceFigures>;

const isSuggestion = (v: unknown): v is PriceSuggestion =>
  isObject(v) && isNum(v.recommended) && isNum(v.min) && isNum(v.max) && isNum(v.offers) && typeof v.for_input === 'string' && typeof v.fetched_at === 'string';

const priceCurrentSchema = z.custom<Record<string, PriceSuggestion>>(v => isObject(v) && Object.values(v).every(isSuggestion));

/** Stored recommendations by ad id, from the `ad-stats` dataset's current file, else from `.ad-stats.json`. */
function readPriceLegacy(ws: string): Record<string, PriceSuggestion> | null {
  const collect = (records: unknown): Record<string, PriceSuggestion> => {
    const out: Record<string, PriceSuggestion> = {};
    if (!isObject(records)) return out;
    for (const [id, rec] of Object.entries(records)) {
      if (isObject(rec) && isSuggestion(rec.price_suggestion)) out[id] = rec.price_suggestion;
    }
    return out;
  };
  let found = collect(readStatsCurrent(ws)?.ads);
  if (Object.keys(found).length === 0) found = collect(readLegacyStats(ws)?.ads);
  return Object.keys(found).length > 0 ? found : null;
}

export const priceFigures = (s: PriceSuggestion): PriceFigures => ({ recommended: s.recommended, min: s.min, max: s.max, offers: s.offers });

const priceLegacy: LegacySource = {
  file: '.ad-stats.json',
  read: readPriceLegacy,
  toTarget(raw) {
    const current = raw as Record<string, PriceSuggestion>;
    const days = new Map<string, PriceDay>();
    for (const [id, s] of Object.entries(current)) {
      const day = utcDay(s.fetched_at);
      if (day) days.set(day, { ...days.get(day), [id]: priceFigures(s) });
    }
    return { current, entries: [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([at, value]) => ({ at, value })) };
  },
  count: raw => Object.keys(raw as object).length,
  countTarget: target => Object.keys((target as { current: object }).current).length,
};

// ─── Messages, bot runs ───────────────────────────────────────────────────────

/** Unread messages and conversations of the account on one day; counts only, never contents or names. */
export interface MessageCounts {
  unread: number;
  conversations: number;
}

export type MessageCountsCurrent = MessageCounts & { at: string };

const countsCurrentSchema = z.custom<MessageCountsCurrent>(v => isObject(v) && typeof v.at === 'string' && isNum(v.unread) && isNum(v.conversations));

/** One finished bot run: no ad titles or texts. `id` makes a repeated write a no-op. */
export interface JobRun {
  id: string;
  command: string;
  result: string;
  durationMs: number;
  /** Ads the run skipped or Kleinanzeigen rejected. */
  rejections: number;
}

const jobRunSchema = z.custom<JobRun>(v => isObject(v) && typeof v.id === 'string' && typeof v.command === 'string');

/** A bot run entry is kept for as many runs as this, whatever the retention period. */
export const JOB_RUNS_MAX = 5000;

export const HISTORY_DATASETS: DatasetEntry<unknown>[] = [
  { name: 'reputation', scope: 'user', group: 'account', history: true, schema: reputationCurrentSchema, version: 1, read: 'users', mode: 0o600, partition: 'month', legacy: reputationLegacy },
  { name: 'quota', scope: 'user', group: 'account', history: true, schema: quotaSchema, version: 1, read: 'users', mode: 0o600, partition: 'month', legacy: quotaLegacy },
  { name: 'price-suggestions', scope: 'user', group: 'ads', history: true, schema: priceCurrentSchema, version: 1, read: 'users', mode: 0o600, partition: 'month', legacy: priceLegacy },
  { name: 'messages-counts', scope: 'user', group: 'account', history: true, schema: countsCurrentSchema, version: 1, read: 'users', mode: 0o600, partition: 'month' },
  { name: 'jobs', scope: 'user', group: 'account', history: true, schema: jobRunSchema, version: 1, read: 'users', mode: 0o600, partition: 'month', keep: { max: JOB_RUNS_MAX } },
];
