import { loadStats } from '@/lib/stats/stats-fetcher';
import { syncOnlineIdsFromApi } from '@/lib/bot/hooks';
import { isWorkspaceJobRunning } from '@/lib/bot/jobs';
import { deferredWorkspaces, getAttempt, isSyncing, syncKaState } from '@/lib/stats/sync-flight';
import { DEFERRED_RETRY_MS } from '@/lib/stats/sync-labels';
import type { SyncOutcome, SyncState } from '@/types/stats';

/** A sync younger than this (since the last attempt or the stats' last_updated) is not repeated. */
export const MIN_SYNC_INTERVAL_MS = 15 * 60_000;

export function getSyncState(workspace: string): SyncState {
  return { syncing: isSyncing(workspace), sync_status: getAttempt(workspace)?.status ?? null };
}

/**
 * Was Kleinanzeigen asked within the minimum interval? The recorded attempt answers that for every request but the
 * first after a restart; only then is `.ad-stats.json` parsed (`last_updated`). A refused attempt is governed by
 * its own staged backoff (checked before this), so once that is over the next request tries again.
 */
function isFresh(workspace: string): boolean {
  const now = Date.now();
  const attempt = getAttempt(workspace);
  if (attempt?.status === 'deferred') return now - attempt.at < DEFERRED_RETRY_MS;
  if (attempt?.status === 'blocked') return false;
  if (now - (attempt?.at ?? 0) < MIN_SYNC_INTERVAL_MS) return true;
  const written = Date.parse(loadStats(workspace).last_updated);
  return !Number.isNaN(written) && now - written < MIN_SYNC_INTERVAL_MS;
}

async function runSync(workspace: string): Promise<Exclude<SyncOutcome, { status: 'skipped' }>> {
  try {
    const result = await syncKaState(workspace, syncOnlineIdsFromApi);
    return result.status === 'ok' ? { status: 'ok', ads: result.ads.length } : { status: result.status };
  } catch (err) {
    console.error('[live-sync] sync failed:', err);
    return { status: 'unreachable' };
  }
}

/**
 * Refresh status, end dates and online ids from Kleinanzeigen outside a bot job, through the same fetch and write path the jobs use (`syncKaState`,
 * which also joins a job's own running sync). Never while a job of the workspace runs. `force` (explicit user refresh) ignores the minimum interval
 * and every backoff; a background sync keeps the staged refusal backoff.
 */
export function syncLiveStatus(workspace: string, options: { force?: boolean } = {}): Promise<SyncOutcome> {
  if (isSyncing(workspace)) return runSync(workspace);
  if (isWorkspaceJobRunning(workspace)) return Promise.resolve({ status: 'skipped', reason: 'job-running' });

  const attempt = getAttempt(workspace);
  if (!options.force && attempt && Date.now() < attempt.backoffUntil) {
    return Promise.resolve({ status: 'skipped', reason: 'backoff' });
  }
  if (!options.force && isFresh(workspace)) {
    return Promise.resolve({ status: 'skipped', reason: 'fresh' });
  }
  return runSync(workspace);
}

/**
 * The browser is free again (a bot job or the login window ended): sync every workspace whose last attempt found
 * it busy. Fire-and-forget; syncLiveStatus skips a workspace with a running job.
 */
export function retryDeferredSync(): void {
  for (const workspace of deferredWorkspaces()) {
    syncLiveStatus(workspace, { force: true }).catch((err) => console.error('[live-sync] deferred retry failed:', err));
  }
}
