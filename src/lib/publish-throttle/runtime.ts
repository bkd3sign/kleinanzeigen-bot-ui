import { AsyncLocalStorage } from 'async_hooks';
import fs from 'fs';
import { BOT_LINE_START, perAdOutcomes, reportedBatchFailures } from '@/lib/bot/batch-result';
import { HELD_REASONS, adsCount } from '@/lib/publish-queue-text';
import { PAYMENT_STOP_LINE } from '@/lib/bot/diagnostics';
import path from 'path';
import { startJob, recordSkippedJob, jobs } from '@/lib/bot/jobs';
import { profileLockHeld } from '@/lib/bot/browser-cleanup';
import { QUEUE_NOTE_SOURCE } from '@/lib/bot/ads-selector';
import { buildFlags } from '@/lib/bot/flags';
import { lastAttemptOutput, RESUMED_LINE } from '@/lib/bot/last-attempt';
import { buildAdList, type ListedAd } from '@/lib/ads/ad-list';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { resolveExistingPath } from '@/lib/fs/resolve-path';
import { formatTimeBerlin } from '@/lib/format-date';
import { toNFC } from '@/lib/images/normalize';
import { reasonOf } from '@/lib/log/reason';
import { notifyCaptchaStop, notifyPublishFailedStop, notifyQuotaResume, notifyQuotaStop } from '@/lib/push/messages';
import type { Job, JobStatus } from '@/types/bot';
import type { QueueEntry, QueueState, QueueStop } from '@/types/publish-throttle';
import { generalQuotaSnapshot } from '@/lib/stats/quota';
import { getUserWorkspace, loadUsers } from '@/lib/yaml/users';
import { accountInputs, ownerOf, queueWorkspaces } from './accounts';
import { entryOf, rejectReasonOf } from './entries';
import { paidScheduledAds } from './fees';
import { captchaHeld, captchaResumeAt, planRelease, quotaStopHolds, type AccountInput, type Release } from './plan';
import { quotaSkippedLine, paidSkippedLine } from './lines';
import { AD_PUBLISHED, publishedFiles, settlePublished } from './published';
import { refreshQuotaForRelease, type QuotaNumbers } from './quota-brake';
import { readPublishLimit } from './settings';
import { readPublishLog, readQueue, removeFromQueue, updateQueue } from './store';

export interface BatchOptions {
  /** Request lines for the top of the first job's log. */
  log?: string[];
  scheduledBy?: string;
  /** The command of a restart, run verbatim for all files; without it the flags come from the entries (one job per keep-old value). */
  command?: string;
  verbose?: boolean;
  ignoreQuota?: boolean;
  forceVisible?: boolean;
  /** Ads that stay in the queue after this release (for the `[Limit]` line of each job). */
  waiting?: { count: number; nextStartAt?: string };
  /** The batch counts against the user's cap of waiting jobs (the protection is off, so nothing else keeps one batch per account). */
  capped?: boolean;
  /** Checked on the stored queue under the lock that reserves the files: true means the account is held and nothing is taken. */
  held?: (state: QueueState) => boolean;
}

/** Marks an entry rebuilt after a failed start as the oldest, so it is taken first. */
const FRONT = '1970-01-01T00:00:00.000Z';

/** `[Limit] n gestartet – m warten, nächster Start HH:MM` while ads still wait; nothing otherwise. */
function limitLine(started: number, waiting: BatchOptions['waiting']): string[] {
  if (!waiting || waiting.count <= 0) return [];
  const next = waiting.nextStartAt ? `, nächster Start ${formatTimeBerlin(waiting.nextStartAt)}` : '';
  return [`[Limit] ${adsCount(started)} gestartet – ${waiting.count} ${waiting.count === 1 ? 'wartet' : 'warten'}${next}`];
}

/** The workspace-relative POSIX path of a queue file as it is on disk (the queue keeps NFC, the file may be NFD on Linux). */
function onDiskPath(workspace: string, file: string): string {
  const abs = path.join(workspace, file);
  return path.relative(workspace, resolveExistingPath(abs) ?? abs).split(path.sep).join('/');
}

/** Entries for files that were reserved but have no entry any more: rebuilt from the ad list, or dropped when the ad is gone. */
function rebuiltEntries(workspace: string, files: string[], keepOld = false): QueueEntry[] {
  if (files.length === 0) return [];
  const wanted = new Set(files.map(toNFC));
  return buildAdList(workspace, { migrate: false }).ads
    .filter((ad) => wanted.has(toNFC(ad.item.file)))
    .map((ad) => entryOf(workspace, ad, { enqueuedAt: FRONT, feesConfirmed: false, source: 'manual', keepOld }));
}

/**
 * The queue entries for files that go back into the queue: the ones saved when the files were reserved (keep-old, fee consent and the rest stay),
 * rebuilt from the ad list only for files without a saved entry. Files that already have an entry or whose ad is gone give none.
 * Back at the front by default; rejected files count one more rejection and queue up as the newest.
 */
export function returningEntries(workspace: string, state: QueueState, files: string[], keepOld: boolean, rejected = false): QueueEntry[] {
  const saved = new Map((state.reservedEntries ?? []).map((e) => [toNFC(e.file), e]));
  const queued = new Set(state.entries.map((e) => toNFC(e.file)));
  const wanted = [...new Set(files.map(toNFC))].filter((f) => !queued.has(f));
  const rebuilt = new Map(rebuiltEntries(workspace, wanted.filter((f) => !saved.has(f)), keepOld).map((e) => [toNFC(e.file), e]));
  const now = new Date().toISOString();
  return wanted.flatMap((f) => {
    const entry = saved.get(f) ?? rebuilt.get(f);
    if (!entry) return [];
    return [rejected ? { ...entry, enqueuedAt: now, rejections: (entry.rejections ?? 0) + 1 } : { ...entry, enqueuedAt: FRONT }];
  });
}

/**
 * Starts the publish jobs for files the plan released: they leave the queue entries and become `reserved` (they count as used slots
 * until the job is done), then one job per `--keep-old` value starts on the files' on-disk paths. The only place a publish job is started.
 * A release takes only files that are still queued; a restart (explicit `command`) runs files that are already reserved.
 * When a start fails, the files of every job not yet started go back to the queue front and the error is thrown.
 */
export async function startReleasedBatch(workspace: string, userId: string, files: string[], opts: BatchOptions): Promise<Job[]> {
  // Decided under the queue lock on the state stored at that moment, so two releases can never take the same file.
  const reservation = await updateQueue(workspace, (state) => {
    const byFile = new Map(state.entries.map((e) => [toNFC(e.file), e]));
    const taken = new Set(files.map(toNFC).filter((f) => opts.command !== undefined || byFile.has(f)));
    if (taken.size === 0 || opts.held?.(state)) return { result: null };
    const reservedBefore = new Set(state.reserved.map(toNFC));
    const takenEntries = [...taken].flatMap((f) => byFile.get(f) ?? []);
    return {
      state: {
        ...state,
        entries: state.entries.filter((e) => !taken.has(toNFC(e.file))),
        reserved: [...new Set([...reservedBefore, ...taken])],
        reservedEntries: [...(state.reservedEntries ?? []), ...takenEntries],
        ...(reservedBefore.size === 0 ? { reservedAt: new Date().toISOString() } : state.reservedAt ? { reservedAt: state.reservedAt } : {}),
      },
      result: { byFile, taken },
    };
  });
  if (!reservation) return [];
  const { byFile, taken } = reservation;

  const groups = new Map<boolean, string[]>();
  for (const file of taken) {
    const keepOld = !opts.command && byFile.get(file)?.keepOld === true;
    groups.set(keepOld, [...(groups.get(keepOld) ?? []), file]);
  }

  const started: Job[] = [];
  try {
    for (const [keepOld, group] of groups) {
      const onlyNew = group.every((f) => byFile.get(f)?.kind === 'new');
      const command = opts.command ?? `publish ${buildFlags({ ads: onlyNew ? 'new' : 'all', keepOld, verbose: opts.verbose })}`.trim();
      // The request's lines go on the first job only; every job says how many ads it starts itself.
      const log = [...(started.length === 0 ? opts.log ?? [] : []), ...limitLine(group.length, opts.waiting)];
      started.push(startJob(command, workspace, userId, opts.scheduledBy, opts.forceVisible ?? false, {
        files: group.map((f) => onDiskPath(workspace, f)), log: log.length > 0 ? log : undefined, ignoreQuota: opts.ignoreQuota, exemptFromCap: !opts.capped,
      }));
    }
  } catch (err) {
    const back = new Set([...groups.values()].flat().filter((f) => !started.some((j) => j.files?.some((p) => toNFC(p) === f))));
    await updateQueue(workspace, (current) => ({
      state: {
        ...current,
        reserved: current.reserved.filter((f) => !back.has(toNFC(f))),
        // With the protection off nothing waits: a batch that failed to start is not queued for a later release.
        entries: readPublishLimit().enabled ? [...returningEntries(workspace, current, [...back], false), ...current.entries] : current.entries,
      },
      result: undefined,
    }));
    throw err;
  }
  return started;
}

export type ReleaseReason = 'timer' | 'resume' | 'settings' | 'ignore-limit';

/** After the 1st and 2nd run in a row that posted nothing the account waits this long; the 3rd stops it. */
const FAILURE_HOLD_MS = [5 * 60_000, 15 * 60_000];
const FAILURES_UNTIL_STOP = 3;
/** A job that waits for an MFA code longer than this no longer holds its ads. */
const MFA_STUCK_MS = 30 * 60_000;
const MIN_TIMER_MS = 1000;
const MAX_TIMER_MS = 2 ** 31 - 1;
const MAX_HANDLED = 500;
// Only where the bot writes it: a bot log line whose message starts with the marker, so an ad title inside a line cannot match
const CAPTCHA = new RegExp(`${BOT_LINE_START}#?\\s*Captcha (?:vorhanden|erkannt)`, 'gm');

/**
 * Whether the attempt ended on an unanswered captcha: the last `Captcha vorhanden|erkannt` line counts unless the user resumed the paused job after it
 * (the resume marker). The Auth0 token wait is no captcha stop.
 */
function captchaOpen(attempt: string): boolean {
  const last = [...attempt.matchAll(CAPTCHA)].pop();
  if (!last) return false;
  return !attempt.slice(last.index + last[0].length).includes(RESUMED_LINE);
}
const AUTO_CANCELLED = /Job automatisch abgebrochen/;
const PAUSE_UNANSWERED = /keine Antwort auf die (?:Anmeldeaufforderung|Bezahlaufforderung)/;
const PAYMENT_PAUSE = /keine Antwort auf die Bezahlaufforderung/;
/** The bot's closing summary line of a finished batch. */
const BATCH_FINISHED = new RegExp(`${BOT_LINE_START}(?:FERTIG|DONE):`, 'm');
/** An ad the bot rejected this often in finished runs leaves the queue. */
const MAX_REJECTIONS = 3;
/** A stop is replaced only by a higher rank. */
const STOP_RANK: Record<QueueStop['reason'], number> = { quota: 1, failed: 2, cancelled: 3, captcha: 4 };

interface RuntimeState {
  timer?: NodeJS.Timeout;
  initialized?: boolean;
  /** The release that is running; a release asked for meanwhile waits for it, one asked for from inside it (a job ending while its batch starts) runs once afterwards. */
  releasing?: Promise<void>;
  rerun?: boolean;
  /** Jobs whose end was already processed (a job can be reported by two paths). */
  handled: Set<string>;
  /** Accounts that must not start automatically before the time (epoch ms). */
  hold: Map<string, number>;
  mfaTimers: Map<string, NodeJS.Timeout>;
  /** The six-hourly quota check of stopped accounts; one per process, also across a hot reload. */
  quotaTick?: NodeJS.Timeout;
  quotaChecking?: boolean;
  /** `[Kontingent] … – fortgesetzt` lines waiting for the next job of the account. */
  resumeNotes: Map<string, string>;
  /** The one automatic captcha resume per account: when it is due (epoch ms) and its timer. */
  captchaTimers?: Map<string, { at: number; timer: NodeJS.Timeout }>;
}

const g = globalThis as unknown as { __publishThrottle?: RuntimeState };
const runtime = (): RuntimeState => (g.__publishThrottle ??= { handled: new Set(), hold: new Map(), mfaTimers: new Map(), resumeNotes: new Map() });

export interface CallerBatch {
  workspace: string;
  userId: string;
  /** The ad list of the caller's request, when it has one already. */
  listed?: ListedAd[];
  /** An explicit user action: the account's failure pause does not delay it (stops still apply). */
  ignoreHold?: boolean;
  options: Pick<BatchOptions, 'log' | 'scheduledBy' | 'verbose' | 'ignoreQuota' | 'forceVisible'>;
}

export interface AccountRelease {
  release: Release;
  jobs: Job[];
}

interface Recheck {
  dropped: number;
  notes: string[];
}

/**
 * The last look before a batch starts: ads that are gone or inactive leave the queue silently, broken ads leave it with a log line, and ads that now
 * cost money are skipped with a log line. An entry with the user's fee consent is never re-checked. The others follow the fee gate's rule: what
 * Kleinanzeigen's rules name as paid stops them; a scheduled ad (nobody can answer) also stops for local estimates, a manual ad does not.
 * No live question is asked (the release is synchronous). Removes what it drops from the queue.
 */
async function recheck(workspace: string, files: string[], known?: ListedAd[], keepBroken = false): Promise<Recheck> {
  const listed = known ?? buildAdList(workspace, { migrate: false }).ads;
  const byFile = new Map(listed.map((ad) => [toNFC(ad.item.file), ad]));
  const queued = new Map(readQueue(workspace).entries.map((e) => [toNFC(e.file), e]));
  const queuedOf = (ad: ListedAd) => queued.get(toNFC(ad.item.file));
  const unconsented = (ad: ListedAd) => queuedOf(ad)?.feesConfirmed === false;
  const alive: ListedAd[] = [];
  const gone: string[] = [];
  const notes: string[] = [];
  let broken = 0;
  for (const file of files) {
    const ad = byFile.get(toNFC(file));
    if (!ad || ad.item.active === false) {
      gone.push(file);
    } else if (!keepBroken && rejectReasonOf(ad)) {
      gone.push(file);
      broken++;
    } else {
      alive.push(ad);
    }
  }
  if (broken > 0) notes.push(`[Prüfung] ${adsCount(broken)} entfernt – unvollständig`);

  const catalog = alive.some(unconsented) ? loadCatAttrsData() : null;
  if (catalog) {
    const paid = paidScheduledAds(workspace, catalog, listed, alive)
      .filter(({ ad, notice }) => unconsented(ad) && (queuedOf(ad)?.source === 'schedule' || !notice?.approximate));
    if (paid.length > 0) {
      gone.push(...paid.map(({ ad }) => ad.item.file));
      notes.push(paidSkippedLine(paid));
    }
  }
  if (gone.length > 0) await removeFromQueue(workspace, gone);
  return { dropped: gone.length, notes };
}

/** The end of the account's failure pause (epoch ms), 0 when none runs. */
export const holdEnd = (workspace: string): number => runtime().hold.get(workspace) ?? 0;

/** An account with a running batch (or a failure pause the release does not ignore) takes no new batch: the plan sees it with an empty queue but keeps its reservations. */
function isBusy(account: AccountInput, nowMs: number, ignoreHold: boolean): boolean {
  return account.queue.reserved.length > 0 || (!ignoreHold && holdEnd(account.workspace) > nowMs);
}

/** Sets the one shared timer to the earliest moment any account may start again (a freed slot or the end of a failure pause). */
function armTimer(releases: Release[], nowMs: number, off = false): void {
  const state = runtime();
  clearTimeout(state.timer);
  state.timer = undefined;
  const times = off ? [] : [
    ...releases.flatMap((r) => (r.nextStartAt ? [Date.parse(r.nextStartAt)] : [])),
    ...[...state.hold.values()].filter((t) => t > nowMs),
  ].filter((t) => Number.isFinite(t));
  if (times.length === 0) return;
  const delay = Math.min(MAX_TIMER_MS, Math.max(MIN_TIMER_MS, Math.min(...times) - nowMs));
  state.timer = setTimeout(() => {
    state.timer = undefined;
    void refreshThenRelease();
  }, delay);
  state.timer.unref?.();
}

interface ReleaseOptions {
  caller?: CallerBatch;
  workspace?: string;
  now?: Date;
  unlimited?: boolean;
  only?: string;
  /** `all`: no account waits out its failure pause (a resume of everything, or one account that ignores its limit). */
  ignoreHold?: 'all';
}

async function doRelease(opts: ReleaseOptions): Promise<Map<string, AccountRelease>> {
  const now = opts.now ?? new Date();
  const nowMs = now.getTime();
  const base = readPublishLimit();
  const off = !base.enabled;
  const settings = opts.unlimited ? { ...base, perWindow: null } : base;
  // The log is read together with the account view (below), never earlier: a batch that ends while the release awaits moves its slots from `reserved` into the log.
  const caller = opts.caller;
  const notes = new Map<string, string[]>();
  const holdIgnored = (workspace: string) => opts.ignoreHold === 'all' || (caller?.ignoreHold === true && caller.workspace === workspace);
  const busy = (a: AccountInput) => !off && isBusy(a, nowMs, holdIgnored(a.workspace));
  const view = () => accountInputs(caller?.workspace ?? opts.workspace, caller?.listed);

  let releases: Release[];
  let waitingBehindBatch: Release[];
  for (;;) {
    const all = view();
    const publishLog = readPublishLog();
    if (!off) await reconcileQuotaStops(all, base.resumeAtPercent, notes, caller);
    const inputs = all.map((a) => (busy(a) ? { ...a, queue: { ...a.queue, entries: [] } } : a));
    releases = planRelease(inputs, settings, now, publishLog);
    let dropped = false;
    for (const r of releases) {
      if (r.files.length === 0 || (opts.only !== undefined && r.workspace !== opts.only)) continue;
      const result = await recheck(r.workspace, r.files, caller?.workspace === r.workspace ? caller.listed : undefined, off);
      if (result.dropped === 0) continue;
      dropped = true;
      notes.set(r.workspace, [...(notes.get(r.workspace) ?? []), ...result.notes]);
    }
    // Dropped ads free budget for others, so the plan is made again on what is left.
    if (dropped) continue;

    // An account that starts nothing because of its own running batch or failure pause still reports why and until when its ads wait.
    const behind = all.filter((a) => a.queue.entries.length > 0 && busy(a));
    const hypothetical = behind.length > 0 ? planRelease(all, settings, now, publishLog) : [];
    waitingBehindBatch = behind.map((a): Release => {
      const plan = hypothetical.find((r) => r.workspace === a.workspace);
      if (a.queue.reserved.length === 0) {
        const stopped = plan?.waitReason === 'captcha' || plan?.waitReason === 'cancelled' || plan?.waitReason === 'failed' || plan?.waitReason === 'quota';
        if (!stopped) return { workspace: a.workspace, files: [], waitReason: 'failed', nextStartAt: new Date(holdEnd(a.workspace)).toISOString() };
      }
      return { workspace: a.workspace, files: [], ...(plan?.nextStartAt ? { nextStartAt: plan.nextStartAt } : {}), waitReason: plan && plan.files.length > 0 ? 'limit' : plan?.waitReason };
    });
    break;
  }

  const results = new Map<string, AccountRelease>();
  let callerError: unknown;
  const failedStarts = new Set<string>();
  for (const release of releases) {
    let started: Job[] = [];
    let failedStart = false;
    const skipped = opts.only !== undefined && release.workspace !== opts.only;
    const mine = caller?.workspace === release.workspace ? caller : undefined;
    const accountNotes = notes.get(release.workspace) ?? [];
    // A stop, pause or captcha hold set between the plan and this start (the release awaited meanwhile) holds the account: the next release plans again.
    // A quota stop is no such hold: the plan already decides per ad which ads it lets through.
    // The same check runs again under the lock that reserves the files, so a hold set right now cannot be overtaken.
    const holds = (q: QueueState): boolean => !off && ((q.stop !== undefined && q.stop.reason !== 'quota') || q.adminPaused !== undefined || captchaHeld(q, base.scope === 'shared'));
    const heldNow = holds(readQueue(release.workspace));
    if (release.files.length > 0 && !skipped && !heldNow) {
      const resumed = runtime().resumeNotes.get(release.workspace);
      const lines = [...(mine?.options.log ?? []), ...accountNotes, ...(resumed ? [resumed] : [])];
      const waiting = readQueue(release.workspace).entries.length - release.files.length;
      runtime().hold.delete(release.workspace);
      try {
        started = await startReleasedBatch(release.workspace, mine?.userId ?? ownerOf(release.workspace), release.files, {
          ...mine?.options, capped: off && mine !== undefined, held: holds, log: lines.length > 0 ? lines : undefined, waiting: { count: waiting, nextStartAt: release.nextStartAt },
        });
      } catch (err) {
        failedStart = true;
        if (mine) callerError ??= err;
        else console.warn(`[publish-throttle] start failed for ${release.workspace}:`, reasonOf(err));
      }
      runtime().resumeNotes.delete(release.workspace);
    }
    results.set(release.workspace, { release, jobs: started });
    if (failedStart) failedStarts.add(release.workspace);
  }

  // Ads removed in the last look leave a trace in the job list when no job of their account carries the lines.
  for (const [workspace, lines] of notes) {
    if (lines.length === 0 || (results.get(workspace)?.jobs.length ?? 0) > 0 || failedStarts.has(workspace)) continue;
    try {
      recordSkippedJob('publish --ads=all', workspace, caller?.workspace === workspace ? caller.userId : ownerOf(workspace), QUEUE_NOTE_SOURCE, lines.join('\n'), { kind: 'limit' });
    } catch (err) {
      console.warn('[publish-throttle] skipped-job record failed:', reasonOf(err));
    }
  }

  if (opts.unlimited) {
    // The window was ignored for one account; the timer still follows the normal limits of everyone.
    const afterLog = readPublishLog();
    const after = view().map((a) => (isBusy(a, nowMs, opts.ignoreHold === 'all') ? { ...a, queue: { ...a.queue, entries: [] } } : a));
    armTimer(planRelease(after, base, now, afterLog), nowMs);
  } else {
    armTimer(releases, nowMs, off);
  }
  armCaptchaResumes();
  for (const release of waitingBehindBatch) results.set(release.workspace, { release, jobs: [] });
  if (callerError !== undefined) throw callerError;
  return results;
}

/** Marks the async context of a running release, so a release asked for from inside it is told apart from a concurrent one. */
const releaseContext = new AsyncLocalStorage<true>();

/**
 * The one release for every entry point: plans over ALL accounts (the shared budget needs them) and starts every account's batch, never a second
 * one while the account has a batch running. Re-checks the ads right before they start and arms the timer for the next start.
 * A start failure of the caller's own batch is thrown after the other accounts were served; other accounts' failures are logged.
 * A release asked for while one runs (a job that ends the moment it starts) is made once more afterwards, never nested.
 */
export async function releaseAccounts(opts: ReleaseOptions = {}): Promise<Map<string, AccountRelease>> {
  const state = runtime();
  if (state.releasing) {
    if (releaseContext.getStore()) {
      state.rerun = true;
      return new Map();
    }
    await state.releasing;
    return releaseAccounts(opts);
  }
  let finished!: () => void;
  state.releasing = new Promise<void>((resolve) => { finished = resolve; });
  try {
    return await releaseContext.run(true, () => doRelease(opts));
  } finally {
    state.releasing = undefined;
    finished();
    if (state.rerun) {
      state.rerun = false;
      await releaseNow('timer');
    }
  }
}

/**
 * Starts what the limits release now for every account (timer, a resumed stop, changed settings). `resume` without an account also ignores every
 * failure pause; `ignore-limit` bypasses the time window for the given account only (and its failure pause). Never throws: callers are timers, job hooks and routes that must go on.
 */
export async function releaseNow(reason: ReleaseReason, workspace?: string): Promise<Map<string, AccountRelease>> {
  try {
    return await releaseAccounts({
      workspace,
      ...(reason === 'resume' && !workspace ? { ignoreHold: 'all' as const } : {}),
      ...(reason === 'ignore-limit' && workspace ? { unlimited: true, only: workspace, ignoreHold: 'all' as const } : {}),
    });
  } catch (err) {
    console.warn(`[publish-throttle] release (${reason}) failed:`, reasonOf(err));
    return new Map();
  }
}

/** Stops that need a user action before the account may publish again; a quota stop lifts only on Kleinanzeigen's numbers. */
const RESUMABLE: readonly QueueStop['reason'][] = HELD_REASONS;

/**
 * The user's resume: lifts the account's own captcha, cancelled and failed stops and its own captcha hold, resets its failure counter and failure pause.
 * Other accounts keep theirs. Starts nothing; the limits still apply to the release that follows.
 */
export async function resumeAccount(workspace: string): Promise<void> {
  await updateQueue(workspace, (state) => {
    const lifted = state.stop !== undefined && RESUMABLE.includes(state.stop.reason);
    if (!lifted && !state.captchaHold && !state.captchaAutoResumed) return { result: undefined };
    return { state: { ...state, ...(lifted ? { stop: undefined, failures: undefined } : {}), captchaHold: undefined, captchaAutoResumed: undefined }, result: undefined };
  });
  await setFailures(workspace, 0);
  runtime().hold.delete(workspace);
}

/** Lifts the captcha stops and captcha holds of the given accounts. */
async function liftCaptcha(workspaces: Iterable<string>): Promise<void> {
  for (const ws of workspaces) {
    await updateQueue(ws, (state) => {
      const stopped = state.stop?.reason === 'captcha';
      if (!stopped && !state.captchaHold && !state.captchaAutoResumed) return { result: undefined };
      return { state: { ...state, ...(stopped ? { stop: undefined, failures: undefined } : {}), captchaHold: undefined, captchaAutoResumed: undefined }, result: undefined };
    });
  }
}

/** Appends a line to the notes the account's next batch carries in its job log. */
function addResumeNote(workspace: string, line: string): void {
  const notes = runtime().resumeNotes;
  const known = notes.get(workspace);
  notes.set(workspace, known ? `${known}\n${line}` : line);
}

/**
 * The one automatic resume of an account's captcha stop (or shared hold) when its time has come: lifts exactly that stop, marks the account as resumed
 * once (its next captcha stops it for good) and releases what the limits allow. A captcha that was resolved or lifted meanwhile does nothing.
 */
async function resumeAfterCaptchaPause(workspace: string): Promise<void> {
  try {
    const settings = readPublishLimit();
    if (!settings.enabled || !fs.existsSync(workspace)) return;
    const resumed = await updateQueue(workspace, (state) => {
      const due = captchaResumeAt(state, settings.scope === 'shared', settings.captchaResumeHours);
      if (!due || Date.parse(due) > Date.now()) return { result: null };
      const ownStop = state.stop?.reason === 'captcha';
      return {
        state: { ...state, ...(ownStop ? { stop: undefined, failures: undefined } : { captchaHold: undefined }), captchaAutoResumed: true },
        result: { waiting: state.entries.length > 0 },
      };
    });
    if (!resumed) {
      armCaptchaResumes();
      return;
    }
    if (resumed.waiting) addResumeNote(workspace, '[Limit] Captcha-Pause abgelaufen – Warteschlange läuft weiter');
  } catch (err) {
    console.warn(`[publish-throttle] captcha resume failed for ${workspace}:`, reasonOf(err));
  }
  await releaseNow('timer');
}

/**
 * One timer per account for the end of its captcha pause. Derived from the stored stops and holds on every release and at start, so a restart arms them
 * again (a pause that ended while the server was down fires at once) and a changed setting moves or removes them.
 */
function armCaptchaResumes(): void {
  const state = runtime();
  const timers = (state.captchaTimers ??= new Map());
  const settings = readPublishLimit();
  const wanted = new Map<string, number>();
  if (settings.enabled) {
    for (const workspace of queueWorkspaces()) {
      const due = captchaResumeAt(readQueue(workspace), settings.scope === 'shared', settings.captchaResumeHours);
      if (due) wanted.set(workspace, Date.parse(due));
    }
  }
  for (const [workspace, entry] of timers) {
    if (wanted.get(workspace) === entry.at) continue;
    clearTimeout(entry.timer);
    timers.delete(workspace);
  }
  for (const [workspace, at] of wanted) {
    if (timers.has(workspace)) continue;
    const timer = setTimeout(() => {
      timers.delete(workspace);
      resumeAfterCaptchaPause(workspace).catch((err) => console.warn(`[publish-throttle] captcha resume failed for ${workspace}:`, reasonOf(err)));
    }, Math.min(MAX_TIMER_MS, Math.max(MIN_TIMER_MS, at - Date.now())));
    timer.unref?.();
    timers.set(workspace, { at, timer });
  }
}

/** The admin's resume of one account: like the user's, and in shared scope it lifts the captcha stop and hold of every account (the admin lifts it for everyone). */
export async function resumeAccountAsAdmin(workspace: string): Promise<void> {
  await resumeAccount(workspace);
  await liftCaptcha(readPublishLimit().scope === 'shared' ? queueWorkspaces(workspace) : [workspace]);
}

/** The admin's resume-all: lifts every captcha stop and captcha hold. */
export async function liftAllCaptchaStops(): Promise<void> {
  await liftCaptcha(queueWorkspaces());
}

/**
 * After the user logged in again: lifts only the account's own login stop (`failed` with the login detail), resets its failure counter and failure pause.
 * Every other stop, also a captcha stop or hold, stays.
 */
export async function liftLoginStop(workspace: string): Promise<void> {
  await updateQueue(workspace, (state) => ({
    state: state.stop?.reason === 'failed' && state.stop.detail === 'login' ? { ...state, stop: undefined, failures: undefined } : undefined,
    result: undefined,
  }));
  await setFailures(workspace, 0);
  runtime().hold.delete(workspace);
}

/** Every account whose workspace exists, as far as it has an owner who could resume it (the bot dir of a multi-user install may belong to nobody). */
function ownedWorkspaces(): string[] {
  const users = loadUsers()?.users ?? [];
  const owned = new Set(users.map((u) => path.resolve(getUserWorkspace(u.id))));
  const botDir = path.resolve(process.env.BOT_DIR || process.cwd());
  return queueWorkspaces().filter((ws) => !(users.length > 0 && path.resolve(ws) === botDir && !owned.has(botDir)) && fs.existsSync(ws));
}

/**
 * Shared scope: a captcha that `source` hit holds every other account too. Each existing account gets the hold stamp; an account that had none is newly held.
 * Returns the accounts that newly got the hold.
 */
async function stampCaptchaHold(source: string, final = false): Promise<string[]> {
  const since = new Date().toISOString();
  const fresh: string[] = [];
  for (const ws of ownedWorkspaces()) {
    if (path.resolve(ws) === path.resolve(source)) continue;
    const newlyHeld = await updateQueue(ws, (state) => ({
      state: { ...state, captchaHold: { since, source, ...(final || state.captchaAutoResumed ? { final: true as const } : {}) } },
      result: !state.captchaHold && state.stop?.reason !== 'captcha',
    }));
    if (newlyHeld) fresh.push(ws);
  }
  return fresh;
}

/**
 * Admin pause-all: every account that has a workspace gets the admin pause, also an account with nothing queued (its next publish waits too). It is held like a stop
 * but is separate from `stop`: resume and a lifted captcha never touch it. Returns how many accounts hold it afterwards.
 */
export async function pauseAllQueues(): Promise<number> {
  const since = new Date().toISOString();
  const targets = ownedWorkspaces();
  for (const ws of targets) {
    await updateQueue(ws, (state) => ({ state: state.adminPaused ? undefined : { ...state, adminPaused: { since } }, result: undefined }));
  }
  return targets.length;
}


/** Lifts the admin pause of one account, or of every account without `workspace`. The only way it ends. Starts nothing: the release follows. */
export async function resumeAdminPause(workspace?: string): Promise<void> {
  for (const ws of workspace ? [workspace] : queueWorkspaces()) {
    await updateQueue(ws, (state) => ({ state: state.adminPaused ? { ...state, adminPaused: undefined } : undefined, result: undefined }));
  }
}

/**
 * Puts still-reserved files back into the queue with the entries they had; files whose ad is gone are dropped. Normally at the front; files the bot
 * rejected (`rejected`) go behind the waiting entries and are dropped after the third rejection. Returns how many were dropped.
 */
async function requeueFront(workspace: string, files: string[], keepOld: boolean, rejected = false): Promise<number> {
  return updateQueue(workspace, (state) => {
    const reserved = new Set(state.reserved.map(toNFC));
    const back = new Set(files.map(toNFC).filter((f) => reserved.has(f)));
    if (back.size === 0) return { result: 0 };
    const returned = returningEntries(workspace, state, [...back], keepOld, rejected);
    const kept = returned.filter((e) => (e.rejections ?? 0) < MAX_REJECTIONS);
    return {
      state: {
        ...state,
        reserved: state.reserved.filter((f) => !back.has(toNFC(f))),
        entries: rejected ? [...state.entries, ...kept] : [...kept, ...state.entries],
      },
      result: returned.length - kept.length,
    };
  });
}

/** Frees the reserved slots of files that will not run again (the protection is off): they are neither queued again nor stopped. */
async function releaseReserved(workspace: string, files: string[]): Promise<void> {
  const gone = new Set(files.map(toNFC));
  await updateQueue(workspace, (state) => ({
    state: state.reserved.some((f) => gone.has(toNFC(f))) ? { ...state, reserved: state.reserved.filter((f) => !gone.has(toNFC(f))) } : undefined,
    result: undefined,
  }));
}

const ENDED: JobStatus[] = ['completed', 'completed_with_errors', 'failed', 'login_required'];

/**
 * Stops the account's queue for `reason`. A stop is replaced only by a higher-ranked one (captcha > cancelled > failed > quota), never by an equal or lower one;
 * true when the stop was newly set. A new stop starts the failure count over.
 */
async function stopQueue(workspace: string, reason: QueueStop['reason'], extra?: { used: number; limit: number } | { detail: NonNullable<QueueStop['detail']> } | { final: true }): Promise<boolean> {
  return updateQueue(workspace, (state) => applyStop(state, reason, extra));
}

/** The queue with `reason` as its stop (state undefined when an equal or higher-ranked stop is already set). */
function applyStop(state: QueueState, reason: QueueStop['reason'], extra?: { used: number; limit: number } | { detail: NonNullable<QueueStop['detail']> } | { final: true }): { state?: QueueState; result: boolean } {
  if (state.stop && STOP_RANK[state.stop.reason] >= STOP_RANK[reason]) return { result: false };
  return { state: { ...state, failures: undefined, stop: { reason, since: new Date().toISOString(), ...extra } }, result: true };
}

/** Clears a quota stop, sends the one resume push and leaves the log line for the account's next job. Never touches another kind of stop. */
async function liftQuotaStop(workspace: string, used: number, limit: number): Promise<boolean> {
  const lifted = await updateQueue(workspace, (state) => (
    state.stop?.reason === 'quota' ? { state: { ...state, stop: undefined }, result: true } : { result: false }
  ));
  if (!lifted) return false;
  runtime().resumeNotes.set(workspace, `[Kontingent] ${used} von ${limit} – fortgesetzt`);
  notifyQuotaResume(workspace, used, limit);
  return true;
}

/**
 * Synchronous quota decisions of one release, made on the numbers the plan sees (never on a request): an account with general-quota ads waiting on a
 * full quota (and no batch of its own reserving slots, which the numbers already count) gets the quota stop (one push); a quota stop the numbers no
 * longer justify is lifted. Unknown numbers do neither, and a higher-ranked stop is left alone. The caller's own account gets no log line here: the
 * caller reports its full quota itself.
 */
async function reconcileQuotaStops(accounts: AccountInput[], resumeAtPercent: number, notes: Map<string, string[]>, caller?: CallerBatch): Promise<void> {
  for (const account of accounts) {
    const { workspace, queue, freeQuota, quotaPercent } = account;
    if (freeQuota === null || quotaPercent === null) continue;
    const holding = queue.stop?.reason === 'quota';
    if (queue.stop && !holding) continue;
    const due = holding
      ? !quotaStopHolds(account, resumeAtPercent)
      : freeQuota === 0 && queue.reserved.length === 0 && queue.entries.some((e) => e.inGeneralQuota);
    if (!due) continue;
    const snapshot = generalQuotaSnapshot(workspace, caller?.workspace === workspace ? caller.listed : undefined);
    if (!snapshot) continue;
    if (holding) {
      await liftQuotaStop(workspace, snapshot.used, snapshot.limit);
    } else if (await stopQueue(workspace, 'quota', { used: snapshot.used, limit: snapshot.limit })) {
      runtime().resumeNotes.delete(workspace);
      if (caller?.workspace !== workspace) notes.set(workspace, [...(notes.get(workspace) ?? []), quotaSkippedLine(snapshot.used, snapshot.limit, resumeAtPercent)]);
      notifyQuotaStop(workspace, snapshot.used, snapshot.limit);
    }
  }
}

/**
 * A fresh sync of another path (the open app's stats request, refresh, the scheduler's skip-time sync) just wrote new quota numbers: a quota
 * stop of the account is re-evaluated on them at once, and what the budget allows starts. Nothing for an account without a quota stop.
 */
export async function reevaluateQuota(workspace: string): Promise<void> {
  try {
    if (!readPublishLimit().enabled) return;
    if (readQueue(workspace).stop?.reason === 'quota') await releaseNow('timer', workspace);
  } catch (err) {
    console.warn('[publish-throttle] quota re-evaluation failed:', reasonOf(err));
  }
}

/** Accounts a batch could start general-quota ads for: they get fresh numbers before a timer-driven release (a quota stop is one of them, a failed or higher one is not). */
function accountsToRefresh(): string[] {
  return queueWorkspaces().filter((workspace) => {
    const { stop, entries } = readQueue(workspace);
    return (!stop || STOP_RANK[stop.reason] < STOP_RANK.failed) && entries.some((e) => e.inGeneralQuota);
  });
}

/** Fresh quota numbers (background sync, every busy browser waited out) for the accounts that need them, then the release on them. The release stays synchronous. */
async function refreshThenRelease(): Promise<void> {
  try {
    for (const workspace of readPublishLimit().enabled ? accountsToRefresh() : []) await refreshQuotaForRelease(workspace);
  } catch (err) {
    console.warn('[publish-throttle] quota refresh before release failed:', reasonOf(err));
  }
  await releaseNow('timer');
}

/**
 * Re-checks one account's quota with fresh numbers (a background sync that waits out every busy browser; `force` only for the user's own check) and
 * lifts its quota stop when the numbers allow it, then starts what the budget allows. Never sets a stop, never throws; unknown numbers change nothing.
 */
export async function checkQuotaNow(workspace: string, options: { force?: boolean } = {}): Promise<QuotaNumbers> {
  const numbers = await refreshQuotaForRelease(workspace, options);
  try {
    const { freeQuota, quotaPercent, used, limit } = numbers;
    if (freeQuota !== null && quotaPercent !== null && used !== null && limit !== null && !quotaStopHolds(numbers, readPublishLimit().resumeAtPercent)) {
      if (await liftQuotaStop(workspace, used, limit)) await releaseNow('timer');
    }
  } catch (err) {
    console.warn('[publish-throttle] quota check failed:', reasonOf(err));
  }
  return numbers;
}

const QUOTA_TICK_MS = 6 * 3_600_000;

/** Every six hours: refresh only the accounts whose queue the quota holds, one after another. */
async function quotaTick(): Promise<void> {
  if (!readPublishLimit().enabled) return;
  const state = runtime();
  if (state.quotaChecking) return;
  state.quotaChecking = true;
  try {
    for (const workspace of queueWorkspaces()) {
      try {
        if (readQueue(workspace).stop?.reason === 'quota') await checkQuotaNow(workspace);
      } catch (err) {
        console.warn(`[publish-throttle] quota tick failed for ${workspace}:`, reasonOf(err));
      }
    }
  } finally {
    state.quotaChecking = false;
  }
}

async function setFailures(workspace: string, failures: number): Promise<void> {
  await updateQueue(workspace, (state) => ({
    state: (state.failures ?? 0) === failures ? undefined : { ...state, failures: failures > 0 ? failures : undefined },
    result: undefined,
  }));
}

/** A run that failed as a whole: pause the account (5 min, then 15 min), and stop it with one push after the third run in a row. */
async function countFailure(workspace: string): Promise<void> {
  // Counted on the stored value, so two failures reported at once are two failures.
  const outcome = await updateQueue(workspace, (state) => {
    const failures = (state.failures ?? 0) + 1;
    if (failures >= FAILURES_UNTIL_STOP) {
      const stop = applyStop(state, 'failed', { detail: 'failures' });
      return { state: stop.state, result: { failures, stopped: stop.result } };
    }
    return { state: { ...state, failures }, result: { failures, stopped: false } };
  });
  if (outcome.failures >= FAILURES_UNTIL_STOP) {
    if (outcome.stopped) notifyPublishFailedStop(workspace, 'repeated');
    else runtime().hold.set(workspace, Date.now() + FAILURE_HOLD_MS[FAILURE_HOLD_MS.length - 1]);
    return;
  }
  runtime().hold.set(workspace, Date.now() + FAILURE_HOLD_MS[outcome.failures - 1]);
}

/** Settles a finished (or abandoned) batch, decides what happens to the account, and starts what comes next. */
async function endBatch(job: Job, files: string[], stuckAtMfa: boolean): Promise<void> {
  const workspace = job.workspace;
  // The last attempt decides: a captcha of an earlier attempt, solved or retried, is not a reason to stop.
  const attempt = lastAttemptOutput(job);
  const published = publishedFiles(workspace, files, job.started_at, attempt);
  // A run that ended without an error posted what it had to post: files it left no trace for count as published too, so the captcha protection sees them.
  await settlePublished(workspace, job.status === 'completed' ? files : published);
  const done = new Set(published.map(toNFC));
  // A job that freed its reservation at the MFA wait (protection off) no longer owns its files: whoever holds them now is another batch.
  const left = job.reservation_released ? [] : files.filter((f) => !done.has(toNFC(f)));
  // Switched off: nothing is requeued, held or stopped, and no push goes out; what did not run is simply not run again.
  if (!readPublishLimit().enabled) {
    await releaseReserved(workspace, left);
    await releaseNow('timer');
    return;
  }

  const failed = job.status === 'failed';
  const autoCancelled = failed && job.exit_code === -1 && AUTO_CANCELLED.test(attempt);
  const userCancelled = failed && job.exit_code === -1 && !autoCancelled;
  const captcha = failed && (job.exit_code !== -1 || autoCancelled) && captchaOpen(attempt);
  // A headless run the bot ended at the payment form needs the user, not another try.
  const paymentStop = job.status !== 'completed' && attempt.includes(PAYMENT_STOP_LINE);
  const needsUser = stuckAtMfa || paymentStop || job.status === 'login_required' || (autoCancelled && PAUSE_UNANSWERED.test(attempt));

  // Ads the bot reported on itself (its batch finished, or as many ads failed as are left) were rejected one by one: the account works,
  // only those ads are the problem. A run without such a report failed as a whole (login, config, browser).
  const failedAds = Math.max(perAdOutcomes(attempt).failed, reportedBatchFailures(attempt));
  // Only a run where something succeeded (or that had a single ad) says anything about the ad itself; every ad of a bigger run failing is a failure of the run.
  const anySucceeded = published.length > 0 || AD_PUBLISHED.test(attempt);
  const rejectedAds = job.status !== 'completed' && !captcha && !userCancelled && !needsUser && left.length > 0
    && (anySucceeded || files.length === 1)
    && (BATCH_FINISHED.test(attempt) || (failedAds > 0 && failedAds >= left.length));

  // Anything that did not get its turn goes back to the queue.
  if (job.status !== 'completed') {
    const dropped = await requeueFront(workspace, left, job.command.includes('--keep-old'), rejectedAds);
    if (dropped > 0) job.output += `\n[Prüfung] ${adsCount(dropped)} nach ${MAX_REJECTIONS} Fehlversuchen aus der Warteschlange genommen\n`;
  }
  if (published.length > 0 || job.status === 'completed' || rejectedAds) await setFailures(workspace, 0);

  if (captcha) {
    const shared = readPublishLimit().scope === 'shared';
    // After the one automatic resume the next captcha stops the account for good.
    const final = readQueue(workspace).captchaAutoResumed === true;
    // The push goes to the accounts this event newly holds (the one that hit it and, in shared scope, the others), once.
    if (await stopQueue(workspace, 'captcha', final ? { final: true } : undefined)) {
      // Each recipient is told when its own pause ends on its own (nothing when the stop is final or the cooldown is off).
      const hours = readPublishLimit().captchaResumeHours;
      notifyCaptchaStop(workspace, shared ? await stampCaptchaHold(workspace, final) : [], (ws) => captchaResumeAt(readQueue(ws), shared, hours));
    }
  } else if (userCancelled) {
    await stopQueue(workspace, 'cancelled');
  } else if (needsUser) {
    const kind = PAYMENT_PAUSE.test(attempt) || paymentStop ? 'payment' : 'login';
    if (await stopQueue(workspace, 'failed', { detail: kind })) notifyPublishFailedStop(workspace, kind);
    else runtime().hold.set(workspace, Date.now() + FAILURE_HOLD_MS[0]);
  } else if (published.length === 0 && !rejectedAds && job.status !== 'completed') {
    await countFailure(workspace);
  }
  await releaseNow('timer');
  // The post-job sync brings fresh numbers: a quota stop is re-checked once they are in.
  if (readQueue(workspace).stop?.reason === 'quota') void checkQuotaNow(workspace);
}

function remember(jobId: string): boolean {
  const state = runtime();
  if (state.handled.has(jobId)) return false;
  state.handled.add(jobId);
  if (state.handled.size > MAX_HANDLED) state.handled.delete(state.handled.values().next().value as string);
  return true;
}

function hasLiveJob(workspace: string, statuses: JobStatus[]): boolean {
  return [...jobs.values()].some((j) => j.workspace === workspace && statuses.includes(j.status));
}

/**
 * A job waiting for an MFA code leaves the queue but keeps its ads reserved; nobody answering must not block the account for good.
 * Only a job still waiting for the code (`mfa_required` is cleared by both submit paths) is abandoned; while a run of the account is live the check is repeated.
 */
function watchMfa(job: Job): void {
  const state = runtime();
  if (state.mfaTimers.has(job.job_id)) return;
  const check = async () => {
    state.mfaTimers.delete(job.job_id);
    try {
      if (job.status !== 'mfa_required' || job.mfa_required !== true || !fs.existsSync(job.workspace)) return;
      // Without the protection nothing waits on this job: free a reservation taken while it was on, keep watching (switching it on again abandons the job) and let a late code restart the run.
      if (!readPublishLimit().enabled) {
        await freeMfaReservation(job);
        arm();
        return;
      }
      if (hasLiveJob(job.workspace, ['queued', 'running', 'waiting_for_user'])) {
        arm();
        return;
      }
      if (remember(job.job_id)) {
        // The job gave up: a code entered later must not start its files again; they are queued or held by a newer batch by then.
        job.mfa_required = false;
        await endBatch(job, job.files ?? [], true);
      }
    } catch (err) {
      console.warn('[publish-throttle] MFA timeout failed:', reasonOf(err));
    }
  };
  const arm = () => {
    const timer = setTimeout(() => { void check(); }, MFA_STUCK_MS);
    timer.unref?.();
    state.mfaTimers.set(job.job_id, timer);
  };
  arm();
}

/** Protection off: frees the reservation of a job that waits for an MFA code, once, and marks the job so nothing releases or restarts files it no longer owns. */
async function freeMfaReservation(job: Job): Promise<void> {
  if (job.reservation_released || !job.files || !fs.existsSync(job.workspace)) return;
  await releaseReserved(job.workspace, job.files);
  job.reservation_released = true;
}
/** The protection was just switched off: every publish job still waiting for an MFA code frees its reservation now instead of at its next watchdog tick. */
export async function freeWaitingMfaReservations(): Promise<void> {
  for (const job of jobs.values()) {
    if (job.command.split(/\s+/)[0] === 'publish' && job.status === 'mfa_required' && job.mfa_required === true) await freeMfaReservation(job);
  }
}


async function handleJobEnd(job: Job): Promise<void> {
  if (job.command.split(/\s+/)[0] !== 'publish' || !job.files?.length) return;
  if (job.status === 'mfa_required') {
    if (!readPublishLimit().enabled) await freeMfaReservation(job);
    watchMfa(job);
    return;
  }
  // A job that handed its files to a successor batch (MFA restart) owns nothing: its end must not settle or requeue them.
  if (job.reservation_released) return;
  // A deleted user's workspace must not be written to again (this would recreate its folder).
  if (!ENDED.includes(job.status) || !fs.existsSync(job.workspace) || !remember(job.job_id)) return;
  await endBatch(job, job.files, false);
}

/**
 * Called when a publish job has left the queue for good (not while it waits for an automatic retry): settles what it published, returns the rest to the
 * queue front, stops the queue after a captcha, a cancel, a login wall or three failures in a row, and starts what the budget allows next.
 * Never throws into the queue.
 */
export async function onPublishJobFinished(job: Job): Promise<void> {
  try {
    await handleJobEnd(job);
  } catch (err) {
    console.warn('[publish-throttle] job end failed:', reasonOf(err));
  }
}

/**
 * Server start (idempotent): a batch that was cut by a restart has no job any more. The ads published since it started are settled, the rest returns to
 * the queue front (no captcha is assumed). Live quota numbers are fetched first, then the release starts what the limits allow and sets the timer.
 */
export async function initPublishThrottle(): Promise<void> {
  const state = runtime();
  if (state.initialized) return;
  state.initialized = true;
  try {
    for (const workspace of queueWorkspaces()) {
      try {
        const { reserved, reservedAt } = readQueue(workspace);
        if (reserved.length === 0 || hasLiveJob(workspace, ['queued', 'running', 'waiting_for_user', 'mfa_required'])) continue;
        // A detached bot process survived the app restart and still holds the browser profile: its batch is running, the reservation is real.
        if (profileLockHeld(workspace)) continue;
        // Without the time the batch began nothing can be told as published: everything goes back to the front.
        if (reservedAt) await settlePublished(workspace, publishedFiles(workspace, reserved, reservedAt));
        if (readPublishLimit().enabled) await requeueFront(workspace, readQueue(workspace).reserved, false);
        else await releaseReserved(workspace, readQueue(workspace).reserved);
      } catch (err) {
        console.warn(`[publish-throttle] restart recovery failed for ${workspace}:`, reasonOf(err));
      }
    }
  } catch (err) {
    console.warn('[publish-throttle] restart recovery failed:', reasonOf(err));
  }
  try {
    armCaptchaResumes();
  } catch (err) {
    console.warn('[publish-throttle] captcha resume timers failed:', reasonOf(err));
  }
  if (!state.quotaTick) {
    state.quotaTick = setInterval(() => void quotaTick(), QUOTA_TICK_MS);
    state.quotaTick.unref?.();
  }
  // Live numbers first (a restart may have been long), then the release, then the quota-stopped accounts.
  void refreshThenRelease().then(quotaTick);
}
