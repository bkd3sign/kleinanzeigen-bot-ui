import fs from 'fs';
import { dayKey } from '@/lib/format-date';
import type { Job } from '@/types/bot';
import type { PriceSuggestion, StatsQuota } from '@/types/stats';
import { dataset, monthPartitions, removeMonth, valueFile } from './dataset';
import {
  hasReputationFigure, priceFigures,
  type JobRun, type MessageCounts, type MessageCountsCurrent, type PriceDay, type QuotaDay, type ReputationCurrent, type ReputationValues,
} from './history-datasets';
import { withFileLock } from './lock';
import { markDatasetCleared } from './migrate';
import { REGISTRY } from './registry';

// Writers of the history datasets. Each one keeps `current.json` as the latest state and adds an entry to the
// month file only when there is something new to remember; a failed write never reaches the feature that triggered it
// (the callers catch and log).

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const dayOf = (iso: string, fallback: Date): string => {
  const at = new Date(iso);
  return dayKey(Number.isNaN(at.getTime()) ? fallback : at);
};

/** Today's profile figures; one entry per day, a later call on the same day replaces it. False when nothing new was stored. */
export async function recordReputation(ws: string, values: ReputationValues, now: Date = new Date()): Promise<boolean> {
  if (!hasReputationFigure(values)) return false;
  const ds = dataset<ReputationCurrent, ReputationValues>('reputation', ws);
  const day = dayKey(now);
  const prev = ds.read();
  const { at: prevAt, ...prevValues } = prev ?? { at: '' };
  const unchanged = prev !== null && dayOf(prevAt, now) === day && same(prevValues, values);
  await ds.write({ at: now.toISOString(), ...values });
  if (!unchanged) await ds.upsert([{ at: day, value: values }]);
  return !unchanged;
}

/** The account's quota usage of a sync; an entry for its day only when the buckets differ from the stored ones. */
export async function recordQuota(ws: string, quota: StatsQuota, now: Date = new Date()): Promise<boolean> {
  const ds = dataset<StatsQuota, QuotaDay>('quota', ws);
  let changed = false;
  await ds.update(prev => {
    changed = prev === null || !same(prev.buckets, quota.buckets);
    return quota;
  });
  if (changed) await ds.upsert([{ at: dayOf(quota.fetched_at, now), value: { buckets: quota.buckets } }]);
  return changed;
}

/** Kleinanzeigen's recommendation for one ad; an entry for its day only when its figures differ from the stored ones. */
export async function recordPriceSuggestion(ws: string, adId: number, suggestion: PriceSuggestion): Promise<boolean> {
  const ds = dataset<Record<string, PriceSuggestion>, PriceDay>('price-suggestions', ws);
  const id = String(adId);
  let changed = false;
  await ds.update(prev => {
    const before = prev?.[id];
    changed = !before || !same(priceFigures(before), priceFigures(suggestion));
    return { ...prev, [id]: suggestion };
  });
  if (changed) {
    const day = dayOf(suggestion.fetched_at, new Date());
    const existing = ds.range(day, day)[0]?.value;
    await ds.upsert([{ at: day, value: { ...existing, [id]: priceFigures(suggestion) } }]);
  }
  return changed;
}

/** Unread messages and conversations of the account; one entry per day (the day's last reading), written when they changed or the day is new. */
export async function recordMessageCounts(ws: string, counts: MessageCounts, now: Date = new Date()): Promise<boolean> {
  const ds = dataset<MessageCountsCurrent, MessageCounts>('messages-counts', ws);
  const day = dayKey(now);
  const prev = ds.read();
  if (prev && dayOf(prev.at, now) === day && prev.unread === counts.unread && prev.conversations === counts.conversations) return false;
  await ds.write({ at: now.toISOString(), ...counts });
  await ds.upsert([{ at: day, value: counts }]);
  return true;
}

/** The entry a finished bot run leaves: its command, how it ended, how long it took, how many ads it skipped; no ad texts. */
export function jobRunOf(job: Job, now: Date = new Date()): { at: string; run: JobRun } {
  const finished = job.finished_at ? new Date(job.finished_at) : now;
  const started = Date.parse(job.started_at);
  return {
    at: finished.toISOString(),
    run: {
      id: job.job_id,
      command: job.command,
      result: job.exit_code === -1 ? 'cancelled' : job.status,
      durationMs: Number.isNaN(started) ? 0 : Math.max(0, finished.getTime() - started),
      rejections: job.ad_issues?.length ?? 0,
    },
  };
}

/** Store a finished run once (the job id is the key). Runs are app-side, not account data: they are recorded while an account switch is pending too. */
export async function recordJobRun(ws: string, job: Job, now: Date = new Date()): Promise<boolean> {
  const ds = dataset<JobRun, JobRun>('jobs', ws);
  const { at, run } = jobRunOf(job, now);
  if (ds.entriesOf(at.slice(0, 7)).some(e => e.value.id === run.id)) return false;
  await ds.append([{ at, value: run }]);
  return true;
}

/**
 * Delete the whole history of a workspace: the datasets flagged `history` (daily figures, repost events, ad rounds).
 * Each one is journaled as handled, so the startup migration never imports its legacy file again. Function data and
 * settings stay.
 */
export async function clearHistory(ws: string): Promise<void> {
  for (const entry of REGISTRY) {
    if (entry.scope !== 'user' || !entry.history) continue;
    if (entry.partition === 'month') {
      for (const month of monthPartitions(entry.name, ws).months) await removeMonth(entry, ws, month);
    }
    const file = valueFile(entry, ws);
    await withFileLock(file, () => {
      fs.rmSync(file, { force: true });
      fs.rmSync(`${file}.bak`, { force: true });
    });
    await markDatasetCleared(ws, entry.name);
  }
  // Loaded on demand: the stats modules import the store (import cycle)
  await import('@/lib/stats/price-suggestions').then(m => m.forgetPriceSuggestionState(ws)).catch(() => {});
}
