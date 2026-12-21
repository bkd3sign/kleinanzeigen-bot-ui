import { fetchAdStats } from '@/lib/stats/stats-fetcher';
import { schedulePriceSuggestions } from '@/lib/stats/price-suggestions';
import type { KaAdsResult, KaManageAd } from '@/lib/ka/management-api';
import type { SyncStatus } from '@/types/stats';

/** After a dead session nothing is asked again for this long. */
export const BACKOFF_MS = 60 * 60_000;
/** After a refusal by Kleinanzeigen (403/429) a background sync waits 5, then 15, then 60 minutes. */
export const BACKOFF_STEPS_MS = [5, 15, 60].map(m => m * 60_000);

export interface SyncAttempt {
  at: number;
  status: SyncStatus;
  backoffUntil: number;
}

type Mirror = (workspace: string, ads: KaManageAd[]) => void | Promise<void>;

const running = new Map<string, Promise<KaAdsResult>>();
// A fresh run queued behind the running one; further fresh callers share it.
const queuedFresh = new Map<string, Promise<KaAdsResult>>();
const attempts = new Map<string, SyncAttempt>();
// Refusals in a row per workspace: picks the step of BACKOFF_STEPS_MS; only an ok sync resets it.
const refusals = new Map<string, number>();

export const isSyncing = (workspace: string): boolean => running.has(workspace) || queuedFresh.has(workspace);
export const getAttempt = (workspace: string): SyncAttempt | undefined => attempts.get(workspace);
/** Workspaces whose last attempt found the browser busy (a bot job or the login window): they are owed a sync. */
export const deferredWorkspaces = (): string[] => [...attempts].filter(([, a]) => a.status === 'deferred').map(([ws]) => ws);

function backoffFor(workspace: string, result: KaAdsResult): number {
  if (result.status === 'no-session' || result.status === 'expired') return BACKOFF_MS;
  if (result.status !== 'blocked') {
    if (result.status === 'ok') refusals.delete(workspace);
    return 0; // unreachable and deferred never back off (deferred is retried when the browser is free)
  }
  const streak = refusals.get(workspace) ?? 0;
  refusals.set(workspace, streak + 1);
  return Math.max(BACKOFF_STEPS_MS[Math.min(streak, BACKOFF_STEPS_MS.length - 1)], result.retryAfterMs ?? 0);
}

function record(workspace: string, status: SyncStatus, backoff: number): void {
  const now = Date.now();
  attempts.set(workspace, { at: now, status, backoffUntil: backoff > 0 ? now + backoff : 0 });
}

/**
 * A www request (ad list, action) was answered with JSON again: a running refusal backoff of the sync is over. The
 * refusal streak stays — only a successful ad-list sync resets it, since the ad list may still be refused.
 */
export function clearKaRefusal(workspace: string): void {
  const attempt = attempts.get(workspace);
  if (attempt?.status === 'blocked') attempts.set(workspace, { ...attempt, backoffUntil: 0 });
}

async function run(workspace: string, mirror: Mirror, browserPort?: number): Promise<KaAdsResult> {
  let status: SyncStatus = 'unreachable'; // stays so when the fetch or the mirror throws
  let backoff = 0;
  try {
    const result = await fetchAdStats(workspace, { browserPort });
    if (result.status === 'ok') {
      await mirror(workspace, result.ads);
      // Price recommendations follow in the background; a busy browser or an unreachable Kleinanzeigen just waits for the next sync.
      schedulePriceSuggestions(workspace);
    }
    status = result.status;
    backoff = backoffFor(workspace, result);
    return result;
  } finally {
    record(workspace, status, backoff);
  }
}

function start(workspace: string, mirror: Mirror, browserPort?: number): Promise<KaAdsResult> {
  const started = run(workspace, mirror, browserPort).finally(() => running.delete(workspace));
  running.set(workspace, started);
  return started;
}

/**
 * The one place that asks Kleinanzeigen for the own ad list: fetch + persist the stats, then `mirror` the online ids (bot jobs and the on-demand
 * sync pass `syncOnlineIdsFromApi`). One request per workspace at a time: a caller arriving while one runs gets that request's result. Every
 * run is recorded (also when the mirror throws), so a good job sync ends an earlier backoff.
 * `browserPort`: a logged-in browser already running for this workspace (the bot job's own Chromium) answers the request, as Node is refused
 * without a browser; such a caller never joins a run in flight but queues its own, like a `fresh` caller.
 * `fresh`: the caller changed state on Kleinanzeigen (reserve/activate) and needs an answer not older than that: a fetch already in flight is
 * waited for and a new one follows; page requests arriving while the fresh run is only queued still join the old fetch, once it started they join it.
 */
export function syncKaState(
  workspace: string,
  mirror: Mirror,
  options: { fresh?: boolean; browserPort?: number } = {},
): Promise<KaAdsResult> {
  const inFlight = running.get(workspace);
  if (!inFlight) return start(workspace, mirror, options.browserPort);
  if (!options.fresh && options.browserPort === undefined) return inFlight;

  const queued = queuedFresh.get(workspace);
  if (queued) return queued;
  const next = inFlight
    .catch(() => undefined)
    .then(() => {
      queuedFresh.delete(workspace); // from here on a fresh caller must queue behind the run that starts now
      return start(workspace, mirror, options.browserPort);
    });
  queuedFresh.set(workspace, next);
  return next;
}
