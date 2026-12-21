// Sample account for dashboard cards that have no data yet: one coherent set of ads with synced figures and a month of
// history, so every card draws a believable picture through its normal code path. Dates are relative to the moment of
// the call; nothing is random, nothing is stored, nothing is sent anywhere.
import { useMemo, useState } from 'react';
import type { SampleState } from '@/components/ui';
import {
  countedAds, weekPlan,
  type AdChainRow, type AdListItem, type AdStatsEntry, type CountedAds, type CurrentStats, type DailySeries, type DailyTotal, type JobsView, type PlanDay, type PriceSuggestion,
} from '../sdk';
import { sampleDailySeries, sampleDailyTotals } from './daily';
import { sampleJobs } from './jobs';

const DAY = 86_400_000;
/** Ids of the sample ads: far above anything Kleinanzeigen hands out, so no link could ever match a real ad. */
const FIRST_ID = 9_000_000_001;

interface Row {
  title: string;
  category: string;
  price: number;
  /** Days since activation. */
  days: number;
  views: number;
  watchlist: number;
  replies: number;
  /** Something grew within the last recorded week; false marks a cold ad. */
  warm: boolean;
  /** Days until the platform end date. */
  expiresIn: number;
  /** Repost interval in days and days until the next repost. */
  repost?: { interval: number; dueIn: number };
  /** Automatic price reduction of 10 % per repost down to `min`, `steps` of them already applied. */
  reduction?: { min: number; steps: number };
  /** Kleinanzeigen's recommended price. */
  recommended?: number;
}

const ROWS: readonly Row[] = [
  { title: 'Sofa Dreisitzer grau', category: 'Möbel & Wohnen', price: 320, days: 34, views: 1260, watchlist: 52, replies: 9, warm: true, expiresIn: 26, repost: { interval: 14, dueIn: 3 }, reduction: { min: 220, steps: 2 }, recommended: 290 },
  { title: 'Esstisch Eiche massiv', category: 'Möbel & Wohnen', price: 450, days: 40, views: 380, watchlist: 14, replies: 1, warm: false, expiresIn: 20, repost: { interval: 14, dueIn: 5 }, recommended: 360 },
  { title: 'Kommode Landhausstil', category: 'Möbel & Wohnen', price: 110, days: 14, views: 140, watchlist: 4, replies: 0, warm: false, expiresIn: 46, repost: { interval: 7, dueIn: 2 }, reduction: { min: 80, steps: 1 }, recommended: 90 },
  { title: 'Kinderfahrrad 20 Zoll', category: 'Fahrräder', price: 95, days: 16, views: 160, watchlist: 4, replies: 0, warm: false, expiresIn: 6, recommended: 85 },
  { title: 'Fahrradhelm Kinder', category: 'Fahrräder', price: 15, days: 8, views: 210, watchlist: 9, replies: 2, warm: true, expiresIn: 52 },
  { title: 'E-Bike Trekking 28 Zoll', category: 'Fahrräder', price: 890, days: 22, views: 1480, watchlist: 63, replies: 11, warm: true, expiresIn: 38, repost: { interval: 14, dueIn: 6 }, reduction: { min: 700, steps: 1 }, recommended: 870 },
  { title: 'iPhone 12 128 GB', category: 'Handy & Telefon', price: 290, days: 9, views: 880, watchlist: 41, replies: 7, warm: true, expiresIn: 51, recommended: 300 },
  { title: 'PlayStation 5 Digital', category: 'Konsolen', price: 380, days: 6, views: 1520, watchlist: 77, replies: 12, warm: true, expiresIn: 54 },
  { title: 'Bosch Akkuschrauber Set', category: 'Heimwerken', price: 65, days: 12, views: 300, watchlist: 12, replies: 2, warm: true, expiresIn: 48 },
  { title: 'Gartenstuhl 4er Set', category: 'Garten', price: 80, days: 21, views: 410, watchlist: 18, replies: 0, warm: false, expiresIn: 39 },
  { title: 'Wintermantel Damen M', category: 'Damenmode', price: 45, days: 25, views: 120, watchlist: 3, replies: 0, warm: false, expiresIn: 4 },
  { title: 'Laufband klappbar', category: 'Sport', price: 420, days: 29, views: 230, watchlist: 6, replies: 0, warm: false, expiresIn: 31, repost: { interval: 7, dueIn: 4 }, reduction: { min: 300, steps: 3 }, recommended: 350 },
  { title: 'Kaffeevollautomat', category: 'Haushalt', price: 140, days: 18, views: 610, watchlist: 24, replies: 3, warm: true, expiresIn: 42 },
  { title: 'Kinderwagen Kombi', category: 'Baby & Kind', price: 180, days: 11, views: 390, watchlist: 15, replies: 2, warm: true, expiresIn: 49 },
];

/** Kleinanzeigen's own date format, `D.M.YYYY`. */
const kaDate = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
};

export interface SampleAds {
  ads: AdListItem[];
  /** The synced figures of every ad, as the `ad-stats/current` view carries them. */
  stats: CurrentStats;
  /** Kleinanzeigen's recommendations, as the `price-suggestions/latest` view carries them. */
  suggestions: Record<string, PriceSuggestion>;
  /** One reposted ad and one that is gone, as the `ad-stats/chains` view carries them. */
  chains: AdChainRow[];
  /** Ad id → title. */
  names: Record<string, string>;
  /** The ads that count for the figures (every sample ad does). */
  counted: CountedAds;
  /** The next 7 days: reposts, price steps and end dates of the sample ads. */
  plan: PlanDay[];
  /** The `ad-stats/totals` view. */
  dailyTotals: DailyTotal[];
  /** The `ad-stats/daily` view. */
  dailySeries: DailySeries;
  /** The `jobs/summary` view. */
  jobs: JobsView;
}

/** The sample account at `now` (epoch ms). */
export function sampleAds(now: number): SampleAds {
  const fetchedAt = new Date(now - 18 * 60_000).toISOString();
  const statsAds: Record<string, AdStatsEntry> = {};
  const suggestions: Record<string, PriceSuggestion> = {};
  const names: Record<string, string> = {};

  const ads = ROWS.map((row, i): AdListItem => {
    const id = FIRST_ID + i;
    const key = String(id);
    const interval = row.repost?.interval;
    // The last publish sits so far back that the next repost is due in `dueIn` days
    const updatedOn = interval && row.repost ? now - (interval - row.repost.dueIn) * DAY : now - row.days * DAY;
    const reposts = interval ? 2 : 0;
    names[key] = row.title;
    statsAds[key] = {
      views: row.views,
      watchlist: row.watchlist,
      replies: row.replies,
      state: 'active',
      expires_at: kaDate(now + row.expiresIn * DAY),
      activated_at: kaDate(now - row.days * DAY),
      title: row.title,
      url: null,
      ka_order: i,
      activity_last_7d: row.warm,
    };
    if (row.recommended) {
      suggestions[key] = {
        recommended: row.recommended,
        min: Math.round(row.recommended * 0.8),
        max: Math.round(row.recommended * 1.2),
        offers: 24 + i,
        for_input: `sample-${i}`,
        fetched_at: fetchedAt,
      };
    }
    return {
      id,
      title: row.title,
      price: row.price,
      price_type: 'NEGOTIABLE',
      active: true,
      type: 'OFFER',
      category: row.category,
      images: 4,
      created_on: new Date(updatedOn - reposts * (interval ?? 0) * DAY).toISOString(),
      updated_on: new Date(updatedOn).toISOString(),
      repost_count: reposts,
      republication_interval: interval,
      auto_price_reduction: row.reduction
        ? { enabled: true, strategy: 'PERCENTAGE', amount: 10, min_price: row.reduction.min, delay_reposts: 0, delay_days: 0 }
        : undefined,
      price_reduction_count: row.reduction?.steps ?? 0,
      has_description: true,
      is_changed: false,
      is_orphaned: false,
      is_online: true,
      is_archived: false,
      file: `sample-${i + 1}.yaml`,
    };
  });
  for (const [key, suggestion] of Object.entries(suggestions)) statsAds[key].price_suggestion = suggestion;

  const sofa = String(FIRST_ID);
  const day = (ago: number) => new Date(now - ago * DAY).toISOString().slice(0, 10);
  const chains: AdChainRow[] = [
    {
      id: sofa,
      ids: [String(FIRST_ID + 90), String(FIRST_ID + 91), sofa],
      title: ROWS[0].title,
      deleted: false,
      reposts: 2,
      rounds: [
        { index: 1, from: day(34), to: day(21), online: false, views: 420, watchlist: 15, replies: 2 },
        { index: 2, from: day(20), to: day(8), online: false, views: 470, watchlist: 19, replies: 4 },
        { index: 3, from: day(7), to: null, online: true, views: 370, watchlist: 18, replies: 3 },
      ],
      views: 1260,
      watchlist: 52,
      replies: 9,
    },
    {
      id: String(FIRST_ID + 92),
      ids: [String(FIRST_ID + 92)],
      title: 'Gitarre Akustik Anfänger',
      deleted: true,
      reposts: 0,
      rounds: [],
      views: 340,
      watchlist: 11,
      replies: 2,
    },
  ];

  const stats: CurrentStats = { last_updated: fetchedAt, ads: statsAds };
  return {
    ads, stats, suggestions, chains, names,
    counted: countedAds(ads, stats),
    plan: weekPlan(ads, stats, new Date(now)),
    dailyTotals: sampleDailyTotals(now),
    dailySeries: sampleDailySeries(now),
    jobs: sampleJobs(now),
  };
}

/** What a card reads from a query: while it loads there is no data yet, after a failure there is none either. */
export interface QueryFlags {
  isLoading: boolean;
  isError: boolean;
}

/**
 * The placeholder of a card without data of its own, null when it has data. Every settled read without data shows
 * the sample (a failed one under its own message); only while a query loads the card holds its space with a spinner, so
 * the real data does not shift it.
 */
function sampleState(empty: boolean, ...queries: QueryFlags[]): SampleState | null {
  if (!empty) return null;
  return queries.some((q) => q.isLoading) ? 'loading' : 'sample';
}

/** What a sample says when the data could not be read, unless the widget words it itself. */
const FAILED = { title: 'Nicht abrufbar', text: 'Die Daten konnten gerade nicht gelesen werden.' };

/** What a widget brings for its empty state: sample data, the message, and when its real input counts as empty. */
export interface WidgetSample<D, R, O = void> {
  /** The sample data at `now` (epoch ms); `arg` carries what the data depends on (e.g. the chosen range). */
  data: (now: number, arg: O) => D;
  /** One line above the message text. */
  title?: string;
  text: string;
  /** What the card says when the data could not be read (default: „Nicht abrufbar“). It is shown in the warning tone. */
  failed?: { title: string; text: string };
  /** Whether the widget's real input has nothing to show. */
  isEmpty: (real: R) => boolean;
}

/** The sample of a widget that only reads the account's ads: empty means no ad (or whatever `isEmpty` says). */
export function adsSample<R>(text: string, isEmpty: (real: R) => boolean): WidgetSample<SampleAds, R> {
  return { data: sampleAds, title: 'Noch keine Anzeigen', text, isEmpty };
}

/** The usual emptiness of an ads-only widget. */
export const noAds = (ads: readonly unknown[]): boolean => ads.length === 0;

/** The part of a sample entry the board registry needs, whatever the widget's own types are. */
export interface AnyWidgetSample {
  data: (now: number, arg: never) => unknown;
  title?: string;
  text: string;
  failed?: { title: string; text: string };
  isEmpty: (real: never) => boolean;
}

/**
 * The one place that decides what a widget without data shows: `state` is null with data, `loading` while a query runs
 * and `sample` once the reads settled without data, also after a failed read (then with a message that says so). `data` is the sample data in every state but null
 * (the body keeps its size while loading); `panel` is the `sample` prop of the widget's `Panel`.
 */
export function useSampleOf<D, R, O = void>(sample: WidgetSample<D, R, O>, real: R, queries: QueryFlags[], ...[arg]: O extends void ? [] : [O]) {
  const [now] = useState(() => Date.now());
  const state = sampleState(sample.isEmpty(real), ...queries);
  const active = state !== null;
  const data = useMemo(() => (active ? sample.data(now, arg as O) : null), [active, sample, now, arg]);
  const failed = state === 'sample' && queries.some((q) => q.isError);
  const said = failed ? sample.failed ?? FAILED : { title: sample.title, text: sample.text };
  const panel = state ? { title: said.title, message: said.text, state, failed } : undefined;
  return { state, data, panel };
}
