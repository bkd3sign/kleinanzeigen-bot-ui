import path from 'path';
import { PER_AD_LINE_PREFIX } from '@/lib/bot/batch-result';
import { lastAttemptOutput } from '@/lib/bot/last-attempt';
import { readAd } from '@/lib/yaml/ads';
import { adsCount } from '@/lib/publish-queue-text';
import { resolveExistingPath } from '@/lib/fs/resolve-path';
import { toNFC } from '@/lib/images/normalize';
import type { Job } from '@/types/bot';
import { readQueue, recordPublished, updateQueue } from './store';

const timeOf = (value: unknown): number => {
  if (value instanceof Date) return value.getTime();
  return typeof value === 'string' ? Date.parse(value) : NaN;
};

/** Job-log line of a re-run that is refused because the earlier attempt published every ad. */
export const ALL_PUBLISHED_LINE = '[Limit] alle Anzeigen bereits veröffentlicht – kein erneuter Lauf';

/** The bot's per-ad confirmation of a publish (`Anzeige mit ID n veröffentlicht`); delete lines of the same run (`-> ERFOLG: … gelöscht`) and titles containing the word say nothing about it. */
export const AD_PUBLISHED = new RegExp(`${PER_AD_LINE_PREFIX}(?:ERFOLG: Anzeige mit ID \\d+ veröffentlicht|SUCCESS: ad published with ID \\d+)`, 'm');

/** The bot's line after a republish that renamed the ad's local files: `Lokale Pfadumbenennung (ID <old> -> ID <new>[ (YAML had ID <yaml>)]): …`. */
const RENAMED = /(?:Lokale Pfadumbenennung|Local path renaming) \(ID (\d+) -> ID (\d+)(?: \(YAML had ID (\d+)\))?\)/g;

/** The reposts the bot reported in this log, old id → new id, each pair once. */
export function renamedPairs(log: string): { from: number; to: number }[] {
  const seen = new Set<string>();
  const pairs: { from: number; to: number }[] = [];
  for (const m of log.matchAll(RENAMED)) {
    const key = `${m[1]}>${m[2]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({ from: Number(m[1]), to: Number(m[2]) });
  }
  return pairs;
}

/** The old ids of the ads whose local files the bot renamed in this log. */
function renamedAdIds(log: string): Set<number> {
  const ids = new Set<number>();
  for (const m of log.matchAll(RENAMED)) {
    ids.add(Number(m[1]));
    if (m[3]) ids.add(Number(m[3]));
  }
  return ids;
}

/** Whether the ad file has an id and was created or updated at or after `since` (the bot writes both after a successful post). */
function writtenSince(abs: string, since: number): boolean {
  let ad: Record<string, unknown>;
  try {
    ad = readAd(abs);
  } catch {
    return false;
  }
  if (ad.id === undefined || ad.id === null) return false;
  return Math.max(timeOf(ad.updated_on) || 0, timeOf(ad.created_on) || 0) >= since;
}

/**
 * The files whose ad Kleinanzeigen already took in a run that began at `sinceIso`. A file counts when
 *  (a) it has an id and was created or updated at or after that moment, or
 *  (b) it is gone and the log shows the bot renamed the files of the ad it had when queued (a republished ad gets a new id and new paths), or
 *  (c) it is gone, no rename is logged for it, and the log has more publish confirmations than (a) and (b) account for.
 * `attempt` is the run's log of its last attempt; without it only (a) applies. Unreadable files and files gone without a trace do not count.
 */
export function publishedFiles(workspace: string, files: string[], sinceIso: string, attempt = ''): string[] {
  const since = Date.parse(sinceIso);
  if (Number.isNaN(since)) return [];
  const done = new Set<string>();
  const gone: string[] = [];
  for (const file of files) {
    const abs = resolveExistingPath(path.join(workspace, file));
    if (!abs) gone.push(file);
    else if (writtenSince(abs, since)) done.add(file);
  }
  if (gone.length > 0 && attempt) {
    const adIds = new Map((readQueue(workspace).reservedEntries ?? []).flatMap((e) => (e.adId === undefined ? [] : [[toNFC(e.file), e.adId] as const])));
    const renamed = renamedAdIds(attempt);
    const unexplained: string[] = [];
    for (const file of gone) {
      const adId = adIds.get(toNFC(file));
      if (adId !== undefined && renamed.has(adId)) done.add(file);
      else unexplained.push(file);
    }
    const confirmations = (attempt.match(new RegExp(AD_PUBLISHED, 'gm')) ?? []).length;
    for (const file of unexplained.slice(0, Math.max(0, confirmations - done.size))) done.add(file);
  }
  return files.filter((f) => done.has(f));
}

/** The files of a publish run left after dropping what an earlier attempt of it already published; `null` when it has no stored files. */
export function unpublishedFiles(workspace: string, files: string[] | undefined, sinceIso: string | undefined, attempt = ''): string[] | null {
  if (!files?.length || !sinceIso) return null;
  const done = new Set(publishedFiles(workspace, files, sinceIso, attempt).map(toNFC));
  return files.filter((f) => !done.has(toNFC(f)));
}

/**
 * Ads a stopped run already published no longer hold a slot of the queue: they leave `reserved` and count as published now, so the
 * rolling window stays right. Only files that are still reserved are counted (a finished run settled its own files already).
 */
export async function settlePublished(workspace: string, dropped: string[]): Promise<void> {
  if (dropped.length === 0) return;
  const drop = new Set(dropped.map(toNFC));
  const held = readQueue(workspace).reserved.filter((f) => drop.has(toNFC(f)));
  if (held.length === 0) return;
  // Log first, then free: a crash between the two double-counts slots (conservative) instead of losing them (over-release).
  await recordPublished({ at: new Date().toISOString(), workspace, count: held.length });
  // Applied to the stored state: other steps may have changed the queue while the log was written.
  await updateQueue(workspace, (state) => ({ state: { ...state, reserved: state.reserved.filter((f) => !drop.has(toNFC(f))) }, result: undefined }));
}

/**
 * Before an automatic re-run of the SAME job: drops the ads its earlier attempt published (also the ones the bot renamed) from `job.files`
 * (settling them, see `settlePublished`) and says so in the log. False when nothing is left, then the job must not run again.
 */
export async function trimForRerun(job: Job): Promise<boolean> {
  if (job.command.split(/\s+/)[0] !== 'publish') return true;
  const left = unpublishedFiles(job.workspace, job.files, job.started_at, lastAttemptOutput(job));
  if (left === null || left.length === job.files!.length) return true;
  const leftSet = new Set(left.map(toNFC));
  const dropped = job.files!.filter((f) => !leftSet.has(toNFC(f)));
  await settlePublished(job.workspace, dropped);
  if (left.length === 0) {
    if (!job.output.includes(ALL_PUBLISHED_LINE)) job.output += `\n${ALL_PUBLISHED_LINE}\n`;
    // Everything the job had to do is done: it ends as a success, not as a failure that would send a failed push.
    job.status = 'completed';
    job.exit_code = 0;
    job.hints = undefined;
    job.ad_issues = undefined;
    return false;
  }
  job.files = left;
  job.output += `\n[Limit] ${adsCount(dropped.length)} bereits veröffentlicht – nicht erneut gesendet\n`;
  return true;
}
