// The quota step of every publish entry point (ad form, bulk bar, ⋮ menu, bot commands, repeat): ask before the request when the
// last synced count says it matters, and again on a 409 `quota_full` (`ignore_quota` / `ignore_fees` are the way past it); the route is the
// enforcement point. Pure flow over injected dependencies; `lib/ads/quota-deps.ts` wires the real ones.

import type { Job } from '@/types/bot';
import type { StatsResponse } from '@/types/stats';
import type { Catalog } from '@/types/catalog';
import type { FeeRequiredItem } from '@/types/fees';
import { ApiError } from '@/lib/api/client';
import type { QueueWaitReason } from '@/types/publish-queue';
import type { RunAds } from '@/lib/ads/confirmations';
import { feeRowsOf, withoutPaid, type FeeChoice, type FeeDialogPlan, type FeeRow } from '@/lib/ads/fee-dialog';
import type { FeeNotice } from '@/lib/ads/fee-rules';
import { runTargets } from '@/lib/ads/run-targets';
import { adsSelectorOfCommand } from '@/lib/bot/ads-selector';
import {
  QUOTA_REFRESH_AFTER_MS, buildQuotaView, consumerGoodsLimit, countsAgainstQuota, forecastPublish, generalUsage, partialFilesOf, partsText, sortByOrder,
  type QuotaDialogPlan,
} from '@/lib/ads/quota-view';

/** What the quota dialog resolves to. */
export type QuotaChoice = 'publish' | 'partial' | 'all' | 'draft' | 'cancel';

/** Numbers of the route's 409 answer. */
export interface QuotaFullBody {
  bucket: string;
  /** Name of the summed buckets, as the GUI shows it. */
  label: string;
  used: number;
  limit: number;
  free: number;
  requested: number;
}

/** What the publish routes add to a response: how many ads wait in the publish queue and why some were not taken. */
export interface QueueInfo {
  queued: number;
  next_start_at?: string;
  rejected: { file: string; reason: 'orphaned' | 'outdated' | 'incomplete' }[];
  already_queued: number;
  /** Why the queued ads wait (the plan's reason): a stop of the account, the full quota, or the time limit. */
  wait_reason?: QueueWaitReason;
}

/** Answer of `POST /api/bot/publish` and the repeat route: the job when one started, always the queue numbers. */
export type PublishResponse = (Job & Partial<QueueInfo>) | (Partial<Record<keyof Job, never>> & QueueInfo);

export type PublishOutcome =
  | { status: 'started'; job: Job; queue?: Partial<QueueInfo> }
  /** Everything went into the publish queue; no job started yet. */
  | { status: 'queued'; queue: QueueInfo }
  | { status: 'cancelled' }
  /** The ad stays saved as a draft; nothing was published (the form's „Als Entwurf speichern“). */
  | { status: 'draft' };

/** The outcome of a publish or repeat answer: a started job (with the queue numbers when it carries them), or ads that only queued. */
export const outcomeOf = (res: PublishResponse): PublishOutcome => {
  if (!res.job_id) return { status: 'queued', queue: res as QueueInfo };
  return res.queued === undefined ? { status: 'started', job: res as Job } : { status: 'started', job: res as Job, queue: res };
};

export interface QuotaPublishDeps {
  /** Current `GET /api/stats`; `fresh` skips the query cache. */
  getStats(fresh: boolean): Promise<StatsResponse>;
  /** `POST /api/stats/refresh`; a failure just means the old numbers are used. */
  refresh(): Promise<void>;
  loadCatalog(): Promise<Catalog | null>;
  loadAds(): Promise<RunAds>;
  /** `POST /api/bot/publish` with this body. */
  post(body: Record<string, unknown>): Promise<PublishResponse>;
  /** `GET /api/ads/fees`: fee notice per ad file; a failure just means no fee dialog before the request. */
  loadFees(): Promise<Record<string, FeeNotice>>;
  /** Show the quota dialog. */
  ask(plan: QuotaDialogPlan): Promise<QuotaChoice>;
  /** Show the fee dialog. */
  askFees(plan: FeeDialogPlan): Promise<FeeChoice>;
  now(): number;
  /** The sync before the dialog starts (feedback for the wait). */
  onRefreshing?(): void;
  /** Whether the admin's publish protection is on (the queue state's `enabled`); without it the protection counts as on. */
  protectionOn?(): Promise<boolean>;
}

export interface PublishRequest {
  /** `--ads` selector the run acts on (`new`, `due`, `all`, `changed`, ids). */
  ads: string;
  /** Request body of `POST /api/bot/publish`. */
  body: Record<string, unknown>;
  /** The form already saved the ad: at 100 % „Als Entwurf speichern“ is a way out. */
  offerDraft?: boolean;
  /** Ad files in the order the user sees them (bulk: the list's order; form: the saved ad first); „N veröffentlichen“ takes the first N of it. */
  order?: string[];
}

/** The numbers of a 409 `quota_full`, null for every other error. */
export function quotaFullOf(err: unknown): QuotaFullBody | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const body = err.body as Partial<QuotaFullBody> & { error?: string } | undefined;
  if (body?.error !== 'quota_full' || typeof body.used !== 'number' || typeof body.limit !== 'number') return null;
  return {
    bucket: String(body.bucket ?? ''), label: typeof body.label === 'string' ? body.label : 'Waren',
    used: body.used, limit: body.limit, free: body.free ?? 0, requested: body.requested ?? 0,
  };
}

/** The paid ads of a 409 `fee_required`, null for every other error. */
export function feeRequiredOf(err: unknown): FeeRequiredItem[] | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const body = err.body as { error?: string; fees?: FeeRequiredItem[] } | undefined;
  if (body?.error !== 'fee_required' || !Array.isArray(body.fees) || body.fees.length === 0) return null;
  return body.fees;
}

const rowsOfFees = (fees: FeeRequiredItem[]): FeeRow[] => fees.map((f) => ({ file: f.file, title: f.title?.trim() || '(Ohne Titel)', price: f.price, text: f.text }));

const selectorOf = (req: PublishRequest): string => (req.body.force ? 'all' : req.ads);

/** What the pre-check looks at: the selector (or the exact files of a repeated partial job) and how the dialog may end. */
interface Run {
  selector: string;
  files?: string[];
  order?: string[];
  offerDraft: boolean;
  allowPartial: boolean;
}

type PreflightDeps = Pick<QuotaPublishDeps, 'loadCatalog' | 'getStats' | 'refresh' | 'loadAds' | 'now' | 'onRefreshing' | 'protectionOn'>;

/** `{ queueRest: false }` while the publish protection is off (the dialog then offers „Trotzdem versuchen“ instead of queueing the rest); nothing otherwise, also when the switch is unknown. */
async function queueRestOf(deps: Pick<QuotaPublishDeps, 'protectionOn'>): Promise<{ queueRest?: false }> {
  return (await deps.protectionOn?.().catch(() => true)) === false ? { queueRest: false } : {};
}

/** The dialog before the request, from the last synced count; null = nothing to ask (or no data to ask with). */
async function preflight(run: Run, deps: PreflightDeps): Promise<QuotaDialogPlan | null> {
  const catalog = await deps.loadCatalog();
  if (!catalog) return null;
  let view = buildQuotaView((await deps.getStats(false)).quota, catalog);
  if (!view?.limited) return null;

  // Near the limit the number must be current: a sync first when it is older than 2 minutes. A failed sync keeps the old numbers.
  const age = deps.now() - Date.parse(view.fetchedAt);
  if (view.limited.stage !== 'ok' && !(age <= QUOTA_REFRESH_AFTER_MS)) {
    deps.onRefreshing?.();
    await deps.refresh().catch(() => {});
    view = buildQuotaView((await deps.getStats(true)).quota, catalog);
    if (!view?.limited) return null;
  }

  const { ads, defaultInterval } = await deps.loadAds();
  const chosen = run.files ? new Set(run.files) : null;
  const all = chosen ? ads.filter((a) => chosen.has(a.file)) : runTargets('publish', run.selector, ads, { defaultInterval });
  const targets = sortByOrder(all, run.order);
  const forecast = forecastPublish(targets, view, catalog);
  if (!forecast?.needsDialog) return null;
  return {
    label: forecast.label,
    used: forecast.used,
    limit: forecast.limit,
    requested: forecast.requested,
    free: forecast.free,
    price: forecast.price,
    fetchedAt: view.fetchedAt,
    parts: partsText(view.limited.parts),
    partialFiles: run.allowPartial && run.selector === 'new' ? partialFilesOf(targets, forecast.counted, forecast.free) : null,
    offerDraft: run.offerDraft,
    startsAll: run.selector === 'new' && !chosen ? all.length : null,
    ...(await queueRestOf(deps)),
  };
}

/** The dialog after a 409: the server's numbers (they include queued jobs), the list only for the order of a partial publish. */
async function planFromServer(full: QuotaFullBody, req: PublishRequest | null, deps: Pick<QuotaPublishDeps, 'loadCatalog' | 'getStats' | 'loadAds' | 'protectionOn'>, only?: string[]): Promise<QuotaDialogPlan> {
  const catalog = await deps.loadCatalog().catch(() => null);
  const quota = await deps.getStats(false).then((s) => s.quota).catch(() => undefined);
  // The split of the synced count; left out when the server's number also holds queued jobs (the parts would not add up).
  const usage = generalUsage(quota);
  let partialFiles: string[] | null = null;
  let startsAll: number | null = null;
  if (req && selectorOf(req) === 'new' && catalog) {
    try {
      const { ads, defaultInterval } = await deps.loadAds();
      const targets = sortByOrder(runTargets('publish', 'new', ads, { defaultInterval }), req.order).filter((t) => !only || only.includes(t.file));
      startsAll = targets.length;
      if (full.free > 0) {
        const counted = targets.filter((t) => countsAgainstQuota(catalog, t.category)).map((t) => t.file);
        partialFiles = partialFilesOf(targets, counted, full.free);
      }
    } catch {
      partialFiles = null;
      startsAll = null;
    }
  }
  return {
    label: full.label,
    used: full.used,
    limit: full.limit,
    requested: full.requested,
    free: full.free,
    price: catalog ? consumerGoodsLimit(catalog)?.price ?? null : null,
    fetchedAt: quota?.fetched_at ?? null,
    parts: usage && usage.used === full.used ? partsText(usage.parts) : null,
    partialFiles,
    offerDraft: !!req?.offerDraft,
    startsAll,
    ...(await queueRestOf(deps)),
  };
}

/** Body additions of a choice that continues; null = the choice ends the flow. */
function extrasOf(choice: QuotaChoice, plan: QuotaDialogPlan): Record<string, unknown> | null {
  switch (choice) {
    case 'publish': return {};
    case 'all': return { ignore_quota: true };
    case 'partial': return plan.partialFiles ? { ads: 'new', files: plan.partialFiles, force: undefined } : null;
    default: return null;
  }
}

/** The fee dialog's twin of `extrasOf`: „Trotzdem versuchen“ lets the fees through only (the quota step still runs), `partial` runs the free ads only. */
function feeExtrasOf(choice: FeeChoice, plan: FeeDialogPlan): Record<string, unknown> | null {
  switch (choice) {
    case 'all': return { ignore_fees: true };
    case 'partial': return plan.partialFiles ? { ads: 'new', files: plan.partialFiles, force: undefined } : null;
    default: return null;
  }
}

const endOf = (choice: QuotaChoice | FeeChoice): PublishOutcome => (choice === 'draft' ? { status: 'draft' } : { status: 'cancelled' });

/**
 * Where the paid ads sit in a `new` run. From the list, menu or bot page „N kostenlose veröffentlichen“ is offered. From the form the user
 * means this one ad (`order[0]`): when it is free, the paid ones are other drafts and the partial run (free ones, this ad included) is offered
 * (`otherDraft`); when it is paid itself there is no partial button.
 */
function feePartialOf(req: PublishRequest, paidFiles: string[]): { offered: boolean; otherDraft: boolean } {
  if (selectorOf(req) !== 'new') return { offered: false, otherDraft: false };
  if (!req.offerDraft) return { offered: true, otherDraft: false };
  const formAd = req.order?.[0];
  const otherDraft = !!formAd && !paidFiles.includes(formAd);
  return { offered: otherDraft, otherDraft };
}

/** The fee dialog before the request, from the fee notices and the run's targets; null = nothing costs money (or no data to say so). */
async function feePreflight(req: PublishRequest, deps: Pick<QuotaPublishDeps, 'loadFees' | 'loadAds'>): Promise<FeeDialogPlan | null> {
  const notices = await deps.loadFees();
  if (Object.keys(notices).length === 0) return null;
  const { ads, defaultInterval } = await deps.loadAds();
  const targets = sortByOrder(runTargets('publish', selectorOf(req), ads, { defaultInterval }), req.order);
  const rows = feeRowsOf(targets, notices);
  if (rows.length === 0) return null;
  const paid = rows.map((r) => r.file);
  const { offered, otherDraft } = feePartialOf(req, paid);
  return { kind: 'publish', rows, partialFiles: offered ? withoutPaid(targets, paid) : null, offerDraft: !!req.offerDraft, otherDraft };
}

/** The fee dialog after a 409: the server's paid ads; the list only for the free rest of a `new` run. */
async function feePlanFromServer(fees: FeeRequiredItem[], req: PublishRequest, deps: Pick<QuotaPublishDeps, 'loadAds'>, only?: string[]): Promise<FeeDialogPlan> {
  const paid = fees.map((f) => f.file);
  const { offered, otherDraft } = feePartialOf(req, paid);
  let partialFiles: string[] | null = null;
  if (offered) {
    try {
      const { ads, defaultInterval } = await deps.loadAds();
      const targets = sortByOrder(runTargets('publish', 'new', ads, { defaultInterval }), req.order).filter((t) => !only || only.includes(t.file));
      partialFiles = withoutPaid(targets, paid);
    } catch {
      partialFiles = null;
    }
  }
  return {
    kind: 'publish',
    rows: rowsOfFees(fees),
    partialFiles,
    offerDraft: !!req.offerDraft,
    otherDraft,
  };
}

const filesOf = (extras: Record<string, unknown>): string[] | undefined => (Array.isArray(extras.files) ? extras.files as string[] : undefined);

/**
 * Publish with the fee and quota steps. Resolves `started` (job), `cancelled` or `draft`; throws every error that is
 * neither a full quota nor a fee. The friendly pre-checks never block on their own failure: the route decides then.
 */
export async function publishWithQuota(req: PublishRequest, deps: QuotaPublishDeps): Promise<PublishOutcome> {
  let extras: Record<string, unknown> = {};
  const feePlan = await feePreflight(req, deps).catch(() => null);
  if (feePlan) {
    const choice = await deps.askFees(feePlan);
    const chosen = feeExtrasOf(choice, feePlan);
    if (!chosen) return endOf(choice);
    extras = chosen;
  }

  // „Trotzdem versuchen“ at the fee dialog covers the fees only: a full quota is still asked about.
  const files = filesOf(extras);
  const plan = await preflight({ selector: files ? 'new' : selectorOf(req), files, order: req.order, offerDraft: !!req.offerDraft, allowPartial: true }, deps).catch(() => null);
  if (plan) {
    const choice = await deps.ask(plan);
    const chosen = extrasOf(choice, plan);
    if (!chosen) return endOf(choice);
    extras = { ...extras, ...chosen };
  }

  for (;;) {
    try {
      return outcomeOf(await deps.post({ ...req.body, ...extras }));
    } catch (err) {
      const fees = feeRequiredOf(err);
      if (fees) {
        const feeServerPlan = await feePlanFromServer(fees, req, deps, filesOf(extras));
        const choice = await deps.askFees(feeServerPlan);
        const chosen = feeExtrasOf(choice, feeServerPlan);
        if (!chosen) return endOf(choice);
        extras = { ...extras, ...chosen };
        continue;
      }
      const full = quotaFullOf(err);
      if (!full) throw err;
      const serverPlan = await planFromServer(full, req, deps, filesOf(extras));
      const choice = await deps.ask(serverPlan);
      // publish makes no sense after a 409: the server counted more than the forecast did.
      const chosen = choice === 'publish' ? { ignore_quota: true } : extrasOf(choice, serverPlan);
      if (!chosen) return endOf(choice);
      extras = { ...extras, ...chosen };
    }
  }
}

export interface QuotaRepeatDeps extends Omit<QuotaPublishDeps, 'post' | 'loadFees'> {
  /** `POST /api/jobs/:id/repeat` with this body. */
  postRepeat(jobId: string, body: Record<string, unknown>): Promise<PublishResponse>;
  /** The job to repeat (its command, files and earlier override decide whether and what to ask). */
  getJob(jobId: string): Promise<Pick<Job, 'command' | 'files' | 'ignore_quota'>>;
}

/**
 * repeat of a job (also the automatic repeat after a VNC login): a publish gets the same pre-check as a new one
 * (meter from 80 %, sync when the numbers are old) and the same dialog on a 409. A repeat has no list to narrow, so only
 * publish / queue-the-rest continue; null = the user declined.
 */
export async function repeatWithQuota(jobId: string, deps: QuotaRepeatDeps): Promise<PublishResponse | null> {
  let extras: Record<string, unknown> = {};
  const job = await Promise.resolve().then(() => deps.getJob(jobId)).catch(() => null);
  if (job && job.command.split(/\s+/)[0] === 'publish' && !job.ignore_quota) {
    const plan = await preflight({ selector: adsSelectorOfCommand(job.command), files: job.files, offerDraft: false, allowPartial: false }, deps).catch(() => null);
    if (plan) {
      const choice = await deps.ask(plan);
      if (choice !== 'publish' && choice !== 'all') return null;
      extras = choice === 'all' ? { ignore_quota: true } : {};
    }
  }
  for (;;) {
    try {
      return await deps.postRepeat(jobId, extras);
    } catch (err) {
      const fees = feeRequiredOf(err);
      if (fees) {
        // A repeat has no list to narrow: only „Trotzdem versuchen“ continues, and it passes the fees only.
        const plan: FeeDialogPlan = { kind: 'publish', rows: rowsOfFees(fees), partialFiles: null, offerDraft: false };
        if ((await deps.askFees(plan)) !== 'all') return null;
        extras = { ...extras, ignore_fees: true };
        continue;
      }
      const full = quotaFullOf(err);
      if (!full) throw err;
      const plan = await planFromServer(full, null, deps);
      if ((await deps.ask(plan)) !== 'all') return null;
      extras = { ...extras, ignore_quota: true };
    }
  }
}
