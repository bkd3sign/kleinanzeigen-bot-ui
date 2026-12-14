// What the GUI shows of the account's ad quota: stages, the bucket views of the dashboard card and the status bar,
// and the client-side forecast of a publish. Pure: the server stays the one enforcement point (lib/stats/quota.ts,
// 409 `quota_full`); this is the friendly layer on top and only uses the numbers of the last sync.

import type { Catalog } from '@/types/catalog';
import type { StatsQuota } from '@/types/stats';
import { CONSUMER_GOODS_BUCKET, GENERAL_QUOTA, GENERAL_QUOTA_BUCKETS, getInsertionFee, quotaBucketOf } from '@/lib/ads/insertion-fee';

export type QuotaStage = 'ok' | 'hint' | 'warn' | 'full';

/** Quota numbers older than this are synced anew before a dialog (≥ 80 % only). */
export const QUOTA_REFRESH_AFTER_MS = 2 * 60_000;

/** The status bar of a hint/warning stays hidden this long after „Ausblenden“. */
export const BAR_HIDE_MS = 24 * 60 * 60_000;

/** < 80 % nothing, ≥ 80 % hint, ≥ 90 % warning, 100 % stop. Integer maths: 79/100 and 80/100 must not float into each other. */
export function quotaStage(used: number, limit: number): QuotaStage {
  if (limit <= 0) return 'full';
  if (used >= limit) return 'full';
  if (used * 10 >= limit * 9) return 'warn';
  if (used * 10 >= limit * 8) return 'hint';
  return 'ok';
}

/** Whole percent of the limit that is used, capped at 100. */
export const quotaPercent = (used: number, limit: number): number => (limit > 0 ? Math.min(100, Math.floor((used * 100) / limit)) : 100);

// The names Kleinanzeigen shows for its usage buckets (its own bundle); MOTORS and the combined bucket are both „Fahrzeuge“.
const BUCKET_LABELS: Record<string, string> = {
  CONSUMER_GOODS: 'Waren',
  VEHICLE_PARTS: 'Fahrzeugzubehör',
  SERVICES: 'Dienstleistungen',
  JOBS: 'Jobs',
  CARS: 'Autos',
  MOTORS: 'Fahrzeuge',
  MOTORS_PLUS_CARS: 'Fahrzeuge',
  REAL_ESTATE: 'Immobilien',
};

const CARS_BUCKET = 'CARS';

/** Free new cars per 30 days for private sellers below the price limit (Kleinanzeigen help „Pakete für private Fahrzeuganzeigen“). */
export const CARS_FREE_NEW = 2;

/** Muted line under a combined vehicle count: Kleinanzeigen's own split is not visible in the usage numbers. */
export const VEHICLES_NOTE = 'Autos 2 kostenlos, andere Fahrzeuge 3–5 in 30 Tagen – Kleinanzeigen zählt sie zusammen';

/** Name of an account bucket; an unknown one is shown as Kleinanzeigen names it, readable („REAL_ESTATE“ → „Real estate“). */
export function bucketLabel(bucket: string): string {
  const known = BUCKET_LABELS[bucket];
  if (known) return known;
  const words = bucket.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** One account bucket inside the summed general view: its label and its count of new ads. */
export interface QuotaPart { bucket: string; label: string; used: number }

export interface QuotaBucketView {
  bucket: string;
  label: string;
  /** Kleinanzeigen's own count of new ads in its rolling 30 days. */
  used: number;
  /** Free new ads in 30 days; null = no limit known for the bucket (plain count, never a stop). */
  limit: number | null;
  /** Price per extra ad („1,99 €“) of the limited bucket. */
  price: string | null;
  stage: QuotaStage;
  /** Free slots left; null without a limit. */
  free: number | null;
  /** Shown as „ca. 100“: the link between category and account bucket is only proven for part of the category tree. */
  approximate: boolean;
  /** Free new ads shown as „1 von 2 kostenlos“ without a bar or stop (cars); absent otherwise. */
  freeOf?: number | null;
  /** Muted explanation under the row (combined vehicle count); absent otherwise. */
  note?: string | null;
  /** The buckets summed into `used` when more than one has new ads (goods 96 + vehicle parts 4); absent otherwise. */
  parts?: QuotaPart[];
}

/** The figure of a bucket row without its label: the plain count, or the count against the number of free ads of that bucket. */
export function bucketFigureText(b: Pick<QuotaBucketView, 'used' | 'freeOf'>): string {
  if (b.freeOf == null) return `${b.used}`;
  return b.used <= b.freeOf ? `${b.used} von ${b.freeOf} kostenlos` : `${b.used} (${b.freeOf} kostenlos)`;
}

/** Row text of a bucket without a bar: its label followed by the figure. */
export const bucketRowText = (b: Pick<QuotaBucketView, 'label' | 'used' | 'freeOf'>): string => `${b.label} ${bucketFigureText(b)}`;

/** The split of a summed count as one line (each part's label and count, joined by a plus sign); null for a single bucket. */
export const partsText = (parts: QuotaPart[] | null | undefined): string | null =>
  parts && parts.length > 1 ? parts.map((p) => `${p.label} ${p.used}`).join(' + ') : null;

/** One label for several buckets: commas, the last joined with an ampersand. */
function joinLabels(labels: string[]): string {
  return labels.length <= 1 ? labels.join('') : `${labels.slice(0, -1).join(', ')} & ${labels[labels.length - 1]}`;
}

/** The shared general limit's usage: the sum of every `GENERAL_QUOTA_BUCKETS` entry, named after the ones with new ads. */
export interface GeneralUsage { used: number; label: string; parts: QuotaPart[] }

/** Goods first, then Kleinanzeigen's own order (Array.sort is stable). */
const goodsFirst = (a: { bucket: string }, b: { bucket: string }): number =>
  Number(b.bucket === CONSUMER_GOODS_BUCKET) - Number(a.bucket === CONSUMER_GOODS_BUCKET);

/** Usage of the shared general limit from the last sync; null when the sync reported none of its buckets. */
export function generalUsage(quota: StatsQuota | undefined): GeneralUsage | null {
  const buckets = (quota?.buckets ?? []).filter((b) => GENERAL_QUOTA_BUCKETS.has(b.bucket)).sort(goodsFirst);
  if (buckets.length === 0) return null;
  // Named after the buckets with new ads; goods always (it names the limit), or the first bucket when none has any.
  const named = buckets.filter((b) => b.newAds > 0 || b.bucket === CONSUMER_GOODS_BUCKET);
  const parts = (named.length > 0 ? named : buckets.slice(0, 1)).map((b) => ({ bucket: b.bucket, label: bucketLabel(b.bucket), used: b.newAds }));
  return { used: buckets.reduce((sum, b) => sum + b.newAds, 0), label: joinLabels(parts.map((p) => p.label)), parts };
}

export interface QuotaView {
  /** The summed general view first (when reported), then the other buckets in Kleinanzeigen's own order. */
  buckets: QuotaBucketView[];
  /** The view with a limit, if any (today only the summed `GENERAL_QUOTA`). */
  limited: QuotaBucketView | null;
  fetchedAt: string;
}

interface Limit { limit: number; price: string }

const consumerGoodsLimits = new WeakMap<Catalog, Limit | null>();

/**
 * Free new ads of the general fee cluster (consumer goods, services, jobs, …): the fee set of the first category the
 * catalog links to `CONSUMER_GOODS`. null = the catalog has no such fee (older file) or an unlimited one.
 */
export function consumerGoodsLimit(catalog: Catalog): Limit | null {
  if (consumerGoodsLimits.has(catalog)) return consumerGoodsLimits.get(catalog) ?? null;
  let found: Limit | null = null;
  for (const id of Object.keys(catalog.categories)) {
    if (!catalog.categories[id].insertion_fee || quotaBucketOf(catalog, id) !== CONSUMER_GOODS_BUCKET) continue;
    const fee = getInsertionFee(catalog, id);
    if (fee && fee.newAdsQuota >= 0) {
      found = { limit: fee.newAdsQuota, price: fee.price };
      break;
    }
  }
  consumerGoodsLimits.set(catalog, found);
  return found;
}

/** Bucket views of the last sync; null when the sync carried no quota (nothing to show then). */
export function buildQuotaView(quota: StatsQuota | undefined, catalog: Catalog | null): QuotaView | null {
  if (!quota || quota.buckets.length === 0) return null;
  const limit = catalog ? consumerGoodsLimit(catalog) : null;
  const carsReported = quota.buckets.some((b) => b.bucket === CARS_BUCKET);
  const buckets: QuotaBucketView[] = [];
  // The general buckets count against one limit: one view with their sum, shown even at 0 (it carries the limit).
  const general = generalUsage(quota);
  if (general) {
    buckets.push({
      bucket: GENERAL_QUOTA,
      label: general.label,
      used: general.used,
      limit: limit?.limit ?? null,
      price: limit?.price ?? null,
      stage: limit ? quotaStage(general.used, limit.limit) : 'ok',
      free: limit ? Math.max(0, limit.limit - general.used) : null,
      approximate: limit !== null,
      freeOf: null,
      note: null,
      parts: general.parts.length > 1 ? general.parts : undefined,
    });
  }
  // Every other bucket is a plain count, shown only with usage.
  for (const b of quota.buckets) {
    if (GENERAL_QUOTA_BUCKETS.has(b.bucket) || b.newAds === 0) continue;
    buckets.push({
      bucket: b.bucket,
      label: bucketLabel(b.bucket),
      used: b.newAds,
      limit: null,
      price: null,
      stage: 'ok',
      free: null,
      approximate: false,
      freeOf: b.bucket === CARS_BUCKET ? CARS_FREE_NEW : null,
      note: (b.bucket === 'MOTORS' || b.bucket === 'MOTORS_PLUS_CARS') && !carsReported ? VEHICLES_NOTE : null,
    });
  }
  if (buckets.length === 0) return null;
  return { buckets, limited: buckets.find((b) => b.limit !== null) ?? null, fetchedAt: quota.fetched_at };
}

/** Quota of the category's bucket for the ad form: null where the category never counts against a limit. */
export function quotaForCategory(view: QuotaView | null, catalog: Catalog | null, category: string | null | undefined): QuotaBucketView | null {
  if (!view?.limited || !catalog || !category) return null;
  return countsAgainstQuota(catalog, category) ? view.limited : null;
}

/** True when a new ad in this category counts against the shared general limit (same rule as the server's `splitByBucket`). */
export function countsAgainstQuota(catalog: Catalog, category: string | null | undefined): boolean {
  if (typeof category !== 'string' || !category) return false;
  const bucket = quotaBucketOf(catalog, category);
  if (bucket === null || !GENERAL_QUOTA_BUCKETS.has(bucket)) return false;
  const fee = getInsertionFee(catalog, category);
  return !!fee && fee.newAdsQuota >= 0;
}

/** The numbers of a quota dialog; everything the modal shows. Serializable. */
export interface QuotaDialogPlan {
  label: string;
  used: number;
  limit: number;
  /** New listings this publish would create in the bucket. */
  requested: number;
  free: number;
  price: string | null;
  /** When the used count was synced (ISO), for „Stand vor N Min“. */
  fetchedAt: string | null;
  /** The split of `used` when it sums several buckets (`partsText`); null otherwise. */
  parts: string | null;
  /** Ad files of a partial publish (the free number of counted ads first, uncounted ads kept); null = not possible. */
  partialFiles: string[] | null;
  /** The form already saved the ad: „Als Entwurf speichern“ is offered at 100 %. */
  offerDraft: boolean;
  /** A run of `ads=new` publishes every new ad of the workspace: how many queue-the-rest takes in; null for other runs. */
  startsAll: number | null;
  /** `false` while the publish protection is off: the dialog says „Trotzdem versuchen“ (the ads are posted anyway) instead of „Rest einreihen“. */
  queueRest?: false;
}

export type QuotaDialogKind = 'fits' | 'crossing' | 'full';

/** Which dialog the plan is: all fit (still ≥ 80 %), only some are free, or none. */
export function dialogKind(plan: Pick<QuotaDialogPlan, 'free' | 'requested'>): QuotaDialogKind {
  if (plan.free === 0) return 'full';
  return plan.requested > plan.free ? 'crossing' : 'fits';
}

export interface PublishForecast {
  /** Targets of the run that count against the limited bucket, in list order. */
  counted: string[];
  used: number;
  limit: number;
  free: number;
  requested: number;
  price: string | null;
  label: string;
  /** A dialog is due: ≥ 80 % used, or more new ads than free slots. */
  needsDialog: boolean;
}

interface Target { file: string; category?: string | null; id?: number | null }

/**
 * Forecast of a publish: how many of the `targets` (ads the run touches, in the order the list shows them) create a
 * listing in the limited bucket against the last synced count. null = nothing limited is touched.
 */
export function forecastPublish(targets: Target[], view: QuotaView | null, catalog: Catalog | null): PublishForecast | null {
  const limited = view?.limited;
  if (!limited || limited.limit === null || !catalog) return null;
  const counted = targets.filter((t) => countsAgainstQuota(catalog, t.category)).map((t) => t.file);
  if (counted.length === 0) return null;
  const free = limited.free ?? 0;
  return {
    counted,
    used: limited.used,
    limit: limited.limit,
    free,
    requested: counted.length,
    price: limited.price,
    label: limited.label,
    needsDialog: limited.stage !== 'ok' || counted.length > free,
  };
}

/**
 * Files of a partial publish: every target that does not count against the limit (those stay in the run) and the first
 * `free` counted ones, in list order. Only never-published ads can be chosen (the server takes `files` with `ads=new`).
 */
export function partialFilesOf(targets: Target[], counted: string[], free: number): string[] | null {
  if (free <= 0 || targets.some((t) => t.id)) return null;
  const countedSet = new Set(counted);
  const take = new Set(counted.slice(0, free));
  return targets.filter((t) => !countedSet.has(t.file) || take.has(t.file)).map((t) => t.file);
}

/** Targets in the order the user sees them: the files of `order` first (in that order), every other target after them, as it was. */
export function sortByOrder<T extends { file: string }>(targets: T[], order: string[] | undefined): T[] {
  if (!order?.length) return targets;
  const rank = new Map(order.map((file, i) => [file, i]));
  return targets
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (rank.get(a.t.file) ?? order.length) - (rank.get(b.t.file) ?? order.length) || a.i - b.i)
    .map(({ t }) => t);
}

/**
 * Order of a publish started from a selection (bulk bar) or one ad's ⋮ menu: the selected/clicked ads first, in the
 * order the list shows them (a partial publish must never leave out what the user picked), then the rest of the
 * list as shown. `new` publishes every new ad, so only a partial run narrows it.
 */
export function selectedFirstOrder(selected: Iterable<string>, visible: string[] | undefined): string[] {
  const chosen = new Set(selected);
  const list = visible ?? [];
  const shown = new Set(list);
  return [
    ...list.filter((file) => chosen.has(file)),
    ...[...chosen].filter((file) => !shown.has(file)),
    ...list.filter((file) => !chosen.has(file)),
  ];
}
