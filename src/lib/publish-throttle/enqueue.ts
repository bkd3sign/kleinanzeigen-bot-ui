import type { Job } from '@/types/bot';
import type { QueueEntry } from '@/types/publish-throttle';
import { withUserLabel } from '@/lib/bot/jobs';
import { lastAttemptOutput } from '@/lib/bot/last-attempt';
import { buildAdList, type ListedAd } from '@/lib/ads/ad-list';
import { adsSelectorOfCommand } from '@/lib/bot/ads-selector';
import { isQuotaStale, publishTargets, type Run } from '@/lib/stats/quota';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { toNFC } from '@/lib/images/normalize';
import { entryOf, rejectReasonOf, type RejectReason } from './entries';
import { accountInputs } from './accounts';
import { captchaHeld, type Release } from './plan';
import { readPublishLimit } from './settings';
import { enqueue, readQueue, updateQueue } from './store';
import { releaseAccounts, returningEntries, startReleasedBatch } from './runtime';
import { ALL_PUBLISHED_LINE, settlePublished, unpublishedFiles } from './published';

export type { RejectReason } from './entries';

export interface SubmitOpts {
  feesConfirmed: boolean;
  source: 'schedule' | 'manual';
  scheduledBy?: string;
  /** Lines for the top of the job log. */
  log?: string[];
  keepOld?: boolean;
  verbose?: boolean;
  /** The quota consent of the dialog, kept on the job for repeat. */
  ignoreQuota?: boolean;
  forceVisible?: boolean;
  /** The ad list of this request, when the caller has one already. */
  listed?: ListedAd[];
}

export interface SubmitResult {
  /** The first job that started (a release mixing keep-old values starts one job per value). */
  started?: Job;
  /** Every job that started, in start order (the first is `started`). */
  startedJobs: Job[];
  /** Ads of this request that now wait in the queue. */
  queued: number;
  /** Ads of this request that were newly queued (not already known). */
  added: number;
  nextStartAt?: string;
  /** Why nothing of the queue started although ads wait. */
  waitReason?: Release['waitReason'];
  /** Ads of this request that were queued or running before. */
  alreadyQueued: number;
  rejected: { file: string; reason: RejectReason }[];
}

const REASON_TEXT: Record<RejectReason, string> = { incomplete: 'unvollständig', outdated: 'veraltet', orphaned: 'verwaist' };

/** Job-log line for ads that were not queued because they are broken; null when none. */
export function rejectedLine(rejected: { reason: RejectReason }[]): string | null {
  if (rejected.length === 0) return null;
  const reasons = (Object.keys(REASON_TEXT) as RejectReason[]).filter((r) => rejected.some((x) => x.reason === r)).map((r) => REASON_TEXT[r]);
  return `[Prüfung] ${rejected.length} ${rejected.length === 1 ? 'Anzeige' : 'Anzeigen'} nicht eingereiht – ${reasons.join('/')}`;
}

/**
 * The one way a publish enters the system: broken ads are rejected, the rest is queued, and what the limits release right now
 * for this account starts (one job per keep-old value). Everything else waits in the queue for the throttle. The job log says what was
 * rejected and what waits.
 */
export async function submitPublish(workspace: string, userId: string, run: Run, opts: SubmitOpts): Promise<SubmitResult> {
  const listed = opts.listed ?? buildAdList(workspace, { migrate: false }).ads;
  const stats = loadStats(workspace);
  const rejected: SubmitResult['rejected'] = [];
  const entries: QueueEntry[] = [];
  const enqueuedAt = new Date().toISOString();
  // With the protection off no ad is turned away here and no quota check is reported: the user's confirmation decides.
  const protectionOn = readPublishLimit().enabled;
  for (const ad of publishTargets(workspace, run, listed)) {
    const reason = protectionOn ? rejectReasonOf(ad) : null;
    if (reason) {
      rejected.push({ file: ad.item.file, reason });
      continue;
    }
    entries.push(entryOf(workspace, ad, { enqueuedAt, feesConfirmed: opts.feesConfirmed, source: opts.source, keepOld: opts.keepOld === true }, stats));
  }

  const { existing } = await enqueue(workspace, entries);
  const log = [...(opts.log ?? [])];
  if (protectionOn && isQuotaStale(workspace)) log.push('[Kontingent] Daten älter als 24 h – nicht geprüft');
  const skipped = rejectedLine(rejected);
  if (skipped) log.push(skipped);
  const released = (await releaseAccounts({
    caller: {
      workspace, userId, listed, ignoreHold: opts.source === 'manual',
      options: { log: log.length > 0 ? log : undefined, scheduledBy: opts.scheduledBy, verbose: opts.verbose, ignoreQuota: opts.ignoreQuota, forceVisible: opts.forceVisible },
    },
  })).get(workspace);
  const release = released?.release;
  const jobs = released?.jobs ?? [];
  const started = jobs[0];
  const waitingFiles = new Set(readQueue(workspace).entries.map((e) => toNFC(e.file)));
  const queued = entries.filter((e) => waitingFiles.has(toNFC(e.file))).length;
  return {
    ...(started ? { started } : {}),
    startedJobs: jobs,
    queued,
    added: entries.length - existing,
    ...(release?.nextStartAt ? { nextStartAt: release.nextStartAt } : {}),
    ...(!started && release?.waitReason ? { waitReason: release.waitReason } : {}),
    alreadyQueued: existing,
    rejected,
  };
}

/** The route JSON of a publish: the started job (when there is one) plus what the queue did. */
export function submitResponseBody(result: SubmitResult): Record<string, unknown> {
  return {
    ...(result.started ? withUserLabel(result.started) : {}),
    ...(result.startedJobs.length > 0 ? { job_ids: result.startedJobs.map((j) => j.job_id) } : {}),
    queued: result.queued,
    ...(result.nextStartAt ? { next_start_at: result.nextStartAt } : {}),
    ...(result.waitReason ? { wait_reason: result.waitReason } : {}),
    rejected: result.rejected,
    already_queued: result.alreadyQueued,
  };
}

/**
 * Restart of a publish job after MFA. Its files are still reserved: they start again as one batch unless the account's queue is stopped,
 * then they go back to the queue (out of reserved) to wait for the stop to end. A job without stored files (from before the queue) is
 * submitted by its selector instead.
 */
export async function restartPublishAfterMfa(
  workspace: string,
  userId: string,
  job: { command: string; files?: string[]; ignore_quota?: boolean; started_at?: string; output?: string; run_output_start?: number; reservation_released?: boolean },
): Promise<{ started?: Job; requeued: number; allPublished?: true; heldElsewhere?: true; waitReason?: Release['waitReason']; nextStartAt?: string }> {
  if (!job.files?.length) {
    const result = await submitPublish(workspace, userId, { ads: adsSelectorOfCommand(job.command) }, {
      feesConfirmed: false, source: 'manual', ignoreQuota: job.ignore_quota, keepOld: job.command.includes('--keep-old'), verbose: job.command.includes('--verbose'),
    });
    return { ...(result.started ? { started: result.started } : {}), requeued: result.queued };
  }
  // Ads the stopped run already published must not be posted again, and they no longer hold a reserved slot.
  let files = unpublishedFiles(workspace, job.files, job.started_at, lastAttemptOutput({ output: job.output ?? '', run_output_start: job.run_output_start })) ?? job.files;
  const left = new Set(files.map(toNFC));
  await settlePublished(workspace, job.files.filter((f) => !left.has(toNFC(f))));
  if (files.length === 0) {
    if (job.output !== undefined && !job.output.includes(ALL_PUBLISHED_LINE)) job.output += `\n${ALL_PUBLISHED_LINE}\n`;
    return { requeued: 0, allPublished: true };
  }
  const own = readQueue(workspace); // read after settling, or the settled files would be written back into `reserved`
  const reserved = new Set(own.reserved.map(toNFC));
  if (job.reservation_released) {
    // The job's own reservation was freed (protection off): a reserved file belongs to another batch and must not start twice.
    files = files.filter((f) => !reserved.has(toNFC(f)));
    if (files.length === 0) return { requeued: 0, heldElsewhere: true };
    if (readPublishLimit().enabled) {
      // The protection is on again: the freed files queue up and the normal release decides (stops, pause and window apply).
      // Queued under the lock, against the reservations stored at that moment: a file another batch reserved meanwhile stays out.
      files = await updateQueue(workspace, (cur) => {
        const reservedNow = new Set(cur.reserved.map(toNFC));
        const back = files.filter((f) => !reservedNow.has(toNFC(f)));
        if (back.length === 0) return { result: back };
        const restored = returningEntries(workspace, cur, back, job.command.includes('--keep-old'));
        return { state: { ...cur, entries: [...restored, ...cur.entries] }, result: back };
      });
      const released = (await releaseAccounts({
        caller: { workspace, userId, ignoreHold: true, options: { ignoreQuota: job.ignore_quota, verbose: job.command.includes('--verbose') } },
      })).get(workspace);
      const jobs = released?.jobs ?? [];
      const waiting = new Set(readQueue(workspace).entries.map((e) => toNFC(e.file)));
      return {
        ...(jobs[0] ? { started: jobs[0] } : {}),
        requeued: files.filter((f) => waiting.has(toNFC(f))).length,
        ...(!jobs[0] && released?.release.waitReason ? { waitReason: released.release.waitReason } : {}),
        ...(!jobs[0] && released?.release.nextStartAt ? { nextStartAt: released.release.nextStartAt } : {}),
      };
    }
    const [started] = await startReleasedBatch(workspace, userId, files, { command: job.command, ignoreQuota: job.ignore_quota });
    return { started, requeued: 0 };
  }
  // A job that gave up waiting for the code freed its files: what is no longer reserved sits in the queue or in a newer batch and must not start twice.
  const reservedFiles = files.filter((f) => reserved.has(toNFC(f)));
  if (reservedFiles.length === 0) return { requeued: 0 };
  files = reservedFiles;
  const held = readPublishLimit().enabled && (own.stop !== undefined || own.adminPaused !== undefined || captchaHeld(own, readPublishLimit().scope === 'shared'));
  if (!held) {
    const [started] = await startReleasedBatch(workspace, userId, files, { command: job.command, ignoreQuota: job.ignore_quota });
    return { started, requeued: 0 };
  }
  const back = new Set(files.map(toNFC));
  const requeued = await updateQueue(workspace, (cur) => {
    const restored = returningEntries(workspace, cur, [...back].filter((f) => cur.reserved.some((r) => toNFC(r) === f)), job.command.includes('--keep-old'));
    return {
      state: { ...cur, entries: [...restored, ...cur.entries], reserved: cur.reserved.filter((f) => !back.has(toNFC(f))) },
      result: restored.length,
    };
  });
  return { requeued };
}
