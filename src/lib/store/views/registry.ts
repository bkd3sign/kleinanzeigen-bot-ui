import { dayKey } from '@/lib/format-date';
import { datasetRevision } from '../dataset';
import { REGISTRY } from '../registry';
import { ViewCache } from './cache';
import { chainRows, dailyTotals, dailySeries } from './ad-stats';
import { readCurrentStats } from './ad-stats-current';
import { readPriceSuggestions } from './ads';
import { readJobs } from './jobs';
import { readMessageCounts } from './messages-counts';
import { readQuota } from './quota';
import { readReputationSeries } from './reputation';
import { EXTRA_READS } from './reads';

// The views `GET /api/data/<dataset>/<view>` answers. A view is a pure read of one dataset's files; widgets and
// other consumers never read the files themselves.

export const RANGES = { '30d': 30, '90d': 90, '1y': 365 } as const;
export type Range = keyof typeof RANGES;

export interface ViewDef {
  /** Name of the dataset the view reads. */
  dataset: string;
  view: string;
  /** Who reads the view (widget ids, routes, push); a view nobody reads has no place here. */
  consumers: string[];
  /** Whether the answer depends on a `range`; the default applies when the request names none. */
  range?: { default: Range };
  run(ws: string, days: number, now: Date): unknown | Promise<unknown>;
}

export const VIEWS: readonly ViewDef[] = [
  {
    dataset: 'ad-stats',
    view: 'daily',
    consumers: ['daily-totals'],
    range: { default: '30d' },
    run: (ws, days, now) => dailySeries(dailyTotals(ws), days, now),
  },
  { dataset: 'ad-stats', view: 'totals', consumers: ['kpis', 'weekday-activity'], run: ws => dailyTotals(ws) },
  {
    dataset: 'ad-stats',
    view: 'current',
    consumers: ['hero', 'kpis', 'price-projection', 'price-views', 'age-interest', 'price-suggestion', 'work-list', 'week-plan', 'category-value', 'conversion', 'top-ads', 'categories', 'status', 'stats-table'],
    run: ws => readCurrentStats(ws),
  },
  { dataset: 'ad-stats', view: 'chains', consumers: ['stats-table', 'top-ads'], run: ws => chainRows(ws) },
  { dataset: 'reputation', view: 'series', consumers: ['reputation'], range: { default: '90d' }, run: readReputationSeries },
  { dataset: 'jobs', view: 'summary', consumers: ['kpis', 'job-durations'], range: { default: '30d' }, run: readJobs },
  { dataset: 'quota', view: 'current', consumers: ['quota'], run: ws => readQuota(ws) },
  { dataset: 'messages-counts', view: 'current', consumers: ['hero'], run: ws => readMessageCounts(ws) },
  { dataset: 'price-suggestions', view: 'latest', consumers: ['price-suggestion', 'stats-table'], run: ws => readPriceSuggestions(ws) },
];

/** The view for a request, only for datasets a signed-in user may read; undefined otherwise. */
export function findView(name: string, view: string): ViewDef | undefined {
  const def = VIEWS.find(v => v.dataset === name && v.view === view);
  const entry = REGISTRY.find(e => e.name === name);
  return def && entry?.read === 'users' && entry.scope === 'user' ? def : undefined;
}

const cache = new ViewCache();

/**
 * The view as JSON. Answers are cached per workspace, view, range, day and the dataset's revision, so a view is
 * recomputed only after its dataset was written (or the day changed, which moves every window).
 */
export async function runView(def: ViewDef, ws: string, range: Range | undefined, now: Date = new Date()): Promise<string> {
  const chosen = def.range ? (range ?? def.range.default) : undefined;
  const compute = async () => JSON.stringify(await def.run(ws, chosen ? RANGES[chosen] : 0, now));
  const reads = (EXTRA_READS[`${def.dataset}/${def.view}`] ?? []).map(name => datasetRevision(name, ws));
  const key = [ws, def.dataset, def.view, chosen ?? '', dayKey(now), datasetRevision(def.dataset, ws), ...reads].join('\u0000');
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const json = await compute();
  cache.set(key, json);
  return json;
}

/** Revision of every dataset a signed-in user may read, by name; changes whenever the dataset is written. */
export function readableRevisions(ws: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of REGISTRY) if (entry.read === 'users' && entry.scope === 'user') out[entry.name] = datasetRevision(entry.name, ws);
  return out;
}
