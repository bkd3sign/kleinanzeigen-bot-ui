import { jobs, cancelJob } from '@/lib/bot/jobs';
import { runBotCommand, hasBrowserConnectionError } from '@/lib/bot/runner';
import { onJobStarting, runCompletionHooks } from '@/lib/bot/hooks';
import { activateForLegacyBot, restoreLegacyFlips } from '@/lib/bot/legacy/inactive-ids';
import { stopForBot } from '@/lib/messaging/gateway';
import { releaseBrowserAndRetrySync } from '@/lib/messaging/release-browser';
import { ensureProfileFreeForLaunch } from '@/lib/bot/browser-cleanup';
import { readMergedConfig } from '@/lib/yaml/config';
import { resolveBrowserMode, visibleRunTarget, shouldRetryVisible, canRunVisible, BROWSER_COMMANDS, type BrowserMode } from '@/lib/bot/browser-mode';
import { diagnoseJobOutput } from '@/lib/bot/diagnostics';
import { getVncSession, isVncWindowIdle, stopVncKiosk } from '@/lib/vnc/lifecycle';
import { autoVisibleUntil, recordHeadlessRejection, AUTO_VISIBLE_DAYS } from '@/lib/bot/auto-visible';
import { notifyJobStatus } from '@/lib/push/messages';
import { reasonOf } from '@/lib/log/reason';
import { recordJobRun } from '@/lib/store/history';
import { formatLogTimestamp } from '@/lib/bot/log-time';
import { trimForRerun } from '@/lib/publish-throttle/published';
import { onPublishJobFinished } from '@/lib/publish-throttle/runtime';
import { PREVIOUS_ATTEMPT_MARKER, lastAttemptOutput } from '@/lib/bot/last-attempt';
import { staleLimitMs, lastBotLineForNotice } from '@/lib/bot/stale-limit';

// The next job waits at most this long for the fresh KA sync after a job (then it starts anyway and the log says so)
export const POST_JOB_SYNC_WAIT_MS = 30 * 1000;

// A job paused at a login wall (waiting_for_user) that nobody answers must not hold the global queue
const PAUSED_JOB_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes
const WATCHDOG_INTERVAL_MS = 30 * 1000; // check every 30s

// Delayed profile-lock recovery: after the in-place attempts fail on a held browser profile, the SAME job is re-queued once
// after this delay (outside the queue slot, so other jobs keep running) and then takes its normal turn.
const PROFILE_RETRY_DELAY_MS = 5 * 60 * 1000; // 5 minutes
const MAX_PROFILE_RETRIES = 1; // one delayed re-queue on top of the 2 in-place attempts

interface QueueEntry {
  jobId: string;
  command: string;
  workspace: string;
}

// Singleton queue via globalThis (survives HMR)
const globalQueue = globalThis as unknown as {
  __botQueue?: QueueEntry[];
  __botQueueRunning?: string | null;
  __botRetryTimers?: Map<string, ReturnType<typeof setTimeout>>;
};
if (!globalQueue.__botQueue) {
  globalQueue.__botQueue = [];
}
if (globalQueue.__botQueueRunning === undefined) {
  globalQueue.__botQueueRunning = null;
}
if (!globalQueue.__botRetryTimers) {
  globalQueue.__botRetryTimers = new Map();
}

const queue: QueueEntry[] = globalQueue.__botQueue;
// Pending delayed-retry timers, keyed by jobId (so a cancel can clear the scheduled re-queue).
const retryTimers: Map<string, ReturnType<typeof setTimeout>> = globalQueue.__botRetryTimers;

/**
 * Cancel a pending delayed profile-lock retry for a job (called when the job is cancelled while it
 * sits in the post-failure wait). No-op if none is scheduled.
 */
export function cancelPendingRetry(jobId: string): void {
  const timer = retryTimers.get(jobId);
  if (timer) {
    clearTimeout(timer);
    retryTimers.delete(jobId);
  }
}

/**
 * Re-queue the SAME job (same id/output/modal — never a new job) after PROFILE_RETRY_DELAY_MS.
 * The job sits in 'queued' during the wait but is NOT in the live queue, so it blocks nothing.
 * Guarded against firing after a cancel or a status change while waiting.
 */
export async function scheduleProfileRetry(job: import('@/types/bot').Job, command: string, workspace: string): Promise<boolean> {
  // Ads the failed attempt already published must not be posted again.
  if (!(await trimForRerun(job))) return false;
  job.retry_count = (job.retry_count ?? 0) + 1;
  job.status = 'queued';
  job.exit_code = undefined;
  job.finished_at = undefined;
  job.queue_position = undefined;
  job.hints = undefined;
  job.ad_issues = undefined;
  const at = new Date(Date.now() + PROFILE_RETRY_DELAY_MS);
  job.retry_at = at.toISOString();
  const mins = Math.round(PROFILE_RETRY_DELAY_MS / 60000);
  job.output += `\n--- Browser-Profil war gesperrt. Automatischer Wiederholversuch in ${mins} Min (${at.toLocaleTimeString('de-DE')}) ---\n`;

  const timer = setTimeout(() => {
    retryTimers.delete(job.job_id);
    const current = jobs.get(job.job_id);
    // Skip if the job was cancelled/removed or otherwise changed state while waiting.
    if (!current || current.status !== 'queued' || current.retry_at !== at.toISOString()) return;
    current.retry_at = undefined;
    current.output += `\n--- Automatischer Wiederholversuch gestartet ---\n`;
    enqueueJob(job.job_id, command, workspace);
  }, PROFILE_RETRY_DELAY_MS);
  // Don't let a pending retry keep the process alive on shutdown.
  timer.unref?.();
  retryTimers.set(job.job_id, timer);
  return true;
}

/**
 * AUTO run turned away for being invisible: re-queue the SAME job at once, forced visible
 * (force_visible also prevents a second visible retry), and remember it so the next AUTO runs
 * start visible straight away.
 */
export async function scheduleVisibleRetry(job: import('@/types/bot').Job, command: string, workspace: string): Promise<boolean> {
  // Ads the failed attempt already published must not be posted again.
  if (!(await trimForRerun(job))) return false;
  job.force_visible = true;
  job.status = 'queued';
  job.exit_code = undefined;
  job.finished_at = undefined;
  job.queue_position = undefined;
  job.hints = undefined;
  job.ad_issues = undefined;
  job.output += '\n--- Kleinanzeigen hat den unsichtbaren Browser abgelehnt. Automatischer Wiederholversuch im sichtbaren Browser ---\n';
  void recordHeadlessRejection(workspace);
  job.output += `[Browser] Auto startet die nächsten ${AUTO_VISIBLE_DAYS} Tage direkt sichtbar und versucht es danach wieder unsichtbar.\n`;
  enqueueJob(job.job_id, command, workspace);
  return true;
}

/** AUTO run while Kleinanzeigen recently rejected the invisible browser: start visible at once. */
function applyLearnedVisible(job: import('@/types/bot').Job, command: string, mode: BrowserMode, workspace: string): void {
  if (mode !== 'auto' || job.force_visible || !BROWSER_COMMANDS.has(command.split(/\s+/)[0]) || !canRunVisible()) return;
  const until = autoVisibleUntil(workspace);
  if (!until) return;
  job.force_visible = true;
  job.output += `[Browser] Auto startet sichtbar: Kleinanzeigen hat den unsichtbaren Browser zuletzt abgelehnt (bis ${until.toLocaleDateString('de-DE')}).\n`;
}

/**
 * Check if a bot process is currently running.
 *
 * NOTE: the queue is GLOBAL across all workspaces: at most one bot Chromium runs at a time, so a second user's bot job
 * waits behind the first (and that user's messaging is revived from 'browserless' once the queue drains).
 */
export function isQueueBusy(): boolean {
  return globalQueue.__botQueueRunning !== null;
}

/**
 * The slot is held by a finished job of `workspace` (its post-job sync is running). The bot's own
 * Chromium may still be flushing, but no bot command uses the profile any more.
 */
export function isPostJobPhaseOf(workspace: string): boolean {
  const id = globalQueue.__botQueueRunning;
  const job = id ? jobs.get(id) : undefined;
  return !!job && job.workspace === workspace && job.status !== 'running' && job.status !== 'waiting_for_user';
}

/**
 * Get the job ID of the currently running bot process.
 */
export function getRunningJobId(): string | null {
  return globalQueue.__botQueueRunning ?? null;
}

/**
 * Enqueue a bot command. If no job is running, start immediately.
 * Otherwise, queue it and update the job's status to 'queued'.
 */
export function enqueueJob(jobId: string, command: string, workspace: string): void {
  const job = jobs.get(jobId);

  if (!isQueueBusy()) {
    // Start immediately
    globalQueue.__botQueueRunning = jobId;
    if (job) job.status = 'running';
    executeAndAdvance(jobId, command, workspace);
  } else {
    // Queue it
    queue.push({ jobId, command, workspace });
    if (job) {
      job.status = 'queued';
      job.queue_position = queue.length;
    }
    updateQueuePositions();
  }
}

/**
 * Force-advance the queue after a running job was cancelled externally.
 * Only acts if the given jobId is actually the currently running job.
 */
export function forceAdvanceQueue(jobId: string): void {
  if (globalQueue.__botQueueRunning === jobId) {
    globalQueue.__botQueueRunning = null;
    processNext();

    // Restart all messaging sessions stopped by bot (handles cancellation)
    if (!isQueueBusy()) releaseBrowserAndRetrySync();
  }
}

/**
 * Remove a queued job from the queue (before it starts).
 */
export function dequeueJob(jobId: string): boolean {
  const idx = queue.findIndex((e) => e.jobId === jobId);
  if (idx === -1) return false;
  queue.splice(idx, 1);
  updateQueuePositions();
  return true;
}

/**
 * Execute a job and advance the queue when done.
 * Automatically retries once if Chromium fails to connect (profile race).
 */
async function executeAndAdvance(jobId: string, command: string, workspace: string): Promise<void> {
  const job = jobs.get(jobId);
  if (job) job.last_output_at = new Date().toISOString();

  // mode is decided inside the try (readMergedConfig can throw on a malformed config.yaml) but read again in the finally.
  let mode: BrowserMode = 'auto';

  // Start watchdog that auto-cancels stale jobs. Started before the try (setInterval never throws)
  // so the finally can always clear it; last_output_at above gives it a baseline before prep runs.
  const watchdog = startWatchdog(jobId, command, workspace);

  try {
    // Launch prep runs INSIDE the try so a throw here (e.g. yaml.load on a hand-edited, malformed
    // config.yaml) still reaches the finally and releases the global queue slot. Otherwise one bad
    // config would pin __botQueueRunning forever and deadlock EVERY user's queue until restart.
    mode = resolveBrowserMode(readMergedConfig(workspace));
    if (job) applyLearnedVisible(job, command, mode, workspace);

    // The bot launches its own browser in every mode, so it has priority on the shared profile. A visible run on the VNC display
    // first stops only the kiosk (login) browser, handing a login done there to messaging while the display and viewer stay up.
    if (BROWSER_COMMANDS.has(command.split(/\s+/)[0]) && visibleRunTarget(mode, job?.force_visible ?? false) === 'display') await stopVncKiosk(workspace);
    await stopForBot(workspace);

    // Confirm the profile is free before launch: kills any Chromium still holding THIS workspace's profile, polls (re-killing) until
    // the SingletonLock is released, then clears stale lock files. Session files are kept (no fullWipe) so a warm login survives.
    const prep = await ensureProfileFreeForLaunch(workspace);
    if (!prep.free) {
      // Profile not confirmed free within the window: log WHY from the last poll — a PID list means a live Chromium survived the
      // kills, no or an empty list means the process lookup could not decide in time.
      const detail = prep.holders && prep.holders.length > 0
        ? `noch aktiv: PID ${prep.holders.join(', ')}`
        : 'unbestimmt (Prozess-Lookup-Timeout unter Last)';
      const diag = `[Bereinigung] Browser-Profil nicht als frei bestätigt (${detail}) — Start könnte fehlschlagen`;
      console.warn(`[Queue] ${diag}: ${workspace}`);
      const jobRef = jobs.get(jobId);
      if (jobRef) jobRef.output += `${diag}\n`;
    }

    await activateForLegacyBot(jobId, command, workspace);
    onJobStarting(jobId, command, workspace);
    await runBotCommand(command, jobId, workspace);

    // Auto-retry once when Chromium couldn't connect (stale profile lock or crash).
    // Matches user behaviour: a manual retry always works after a clean profile wipe.
    // A publish batch runs on exact files: ads the first attempt already posted are dropped first (the note goes on top of the retry's log).
    let rerunNote = '';
    let retryNow = false;
    if (job && job.status === 'failed' && hasBrowserConnectionError(job.output)) {
      const before = job.output;
      retryNow = await trimForRerun(job);
      rerunNote = job.output.slice(before.length);
      job.output = before;
      if (!retryNow) job.output += rerunNote;
    }
    if (job && retryNow) {
      // Without the start-log lines: the retry restores them on top of its own output below.
      const startLog = job.start_log ?? '';
      const originalError = job.output.startsWith(startLog) ? job.output.slice(startLog.length) : job.output;

      job.status = 'running';
      job.exit_code = undefined;
      job.finished_at = undefined;
      job.last_output_at = new Date().toISOString();
      job.output = startLog + rerunNote;

      // Full crash-recovery wipe (session + cache) before the retry, then confirm the profile is
      // free — matches the manual retry that reliably works after a clean wipe.
      if (!(await ensureProfileFreeForLaunch(workspace, { fullWipe: true })).free) {
        console.warn(`[Queue] Browser-Profil vor Retry weiterhin gesperrt: ${workspace}`);
      }
      await runBotCommand(command, jobId, workspace);

      // If retry also failed, show both outputs so the user can diagnose (re-read from the map: runBotCommand mutates status by reference).
      const retried = jobs.get(jobId);
      if (retried?.status === 'failed') {
        retried.output += `${PREVIOUS_ATTEMPT_MARKER}\n${originalError}`;
      }
    }
  } catch (err) {
    // runBotCommand can throw before the child spawns (e.g. the VNC stack is missing for a visible run). executeAndAdvance runs
    // fire-and-forget, so the job is marked failed with a clear message instead of surfacing an unhandledRejection.
    const failed = jobs.get(jobId);
    if (failed && failed.status !== 'failed') {
      const message = err instanceof Error ? err.message : String(err);
      failed.status = 'failed';
      failed.exit_code = 1;
      failed.finished_at = new Date().toISOString();
      failed.output = `${failed.output ?? ''}\n${message}\n`;
      const hints = diagnoseJobOutput(message, { browserMode: mode, visibleRun: false, retried: (failed.retry_count ?? 0) > 0, exitCode: 1 });
      failed.hints = hints.length > 0 ? hints : undefined;
    }
  } finally {
    clearInterval(watchdog);
    restoreLegacyFlips(jobId);
    // Every file and settings write of the finished job lands before the slot is released: the next job must not read half-written state.
    let sync: Promise<void> | undefined;
    try {
      sync = (await runCompletionHooks(jobId, command, workspace))?.sync;
    } catch (err) {
      console.warn('[queue] completion hooks failed:', reasonOf(err));
    }
    // The slot also stays taken (bounded) while the fresh KA sync of a finished job writes stats/ad files. Not after a failed or
    // cancelled job (nothing changed worth waiting for).
    const finished = jobs.get(jobId);
    if (sync && finished && finished.status !== 'failed') await waitForPostJobSync(sync, finished);
    globalQueue.__botQueueRunning = null;

    // Delayed profile-lock recovery: a job that still failed with a browser-connection error after the in-place attempts is re-queued
    // after a delay while retry budget is left; the slot is released below regardless, so the wait blocks no other job.
    const finalJob = jobs.get(jobId);
    // Only the LAST attempt's output decides: lines from earlier runs (run_output_start) and an appended previous-attempt error are
    // skipped, so a non-transient final failure (login/config) is not re-queued because of an earlier "Failed to connect" text.
    const lastAttemptText = finalJob ? lastAttemptOutput(finalJob) : '';
    // A cancelled job (exit_code -1) is never re-queued, whatever its log says.
    const cancelled = finalJob?.exit_code === -1;
    let requeued = false;
    if (finalJob && !cancelled && finalJob.status === 'failed'
      && hasBrowserConnectionError(lastAttemptText)
      && (finalJob.retry_count ?? 0) < MAX_PROFILE_RETRIES) {
      requeued = await scheduleProfileRetry(finalJob, command, workspace);
    } else if (finalJob && !cancelled && shouldRetryVisible({
      mode,
      forceVisible: finalJob.force_visible ?? false,
      status: finalJob.status,
      output: lastAttemptText,
      visibleAvailable: canRunVisible(),
    })) {
      requeued = await scheduleVisibleRetry(finalJob, command, workspace);
    }
    // The user hears about the final state only: a run that is retried automatically is not reported, a cancel never.
    if (finalJob && !cancelled && !requeued) {
      try {
        notifyJobStatus(finalJob, finalJob.status);
      } catch (err) {
        console.warn('[queue] push failed:', reasonOf(err)); // best effort: the queue must advance
      }
    }
    // A run that ends for good leaves one history entry; a run that is retried is recorded by its last attempt.
    if (finalJob && !requeued) {
      try {
        await recordJobRun(workspace, finalJob);
      } catch (err) {
        console.warn('[queue] run history failed:', reasonOf(err)); // best effort: the queue must advance
      }
    }

    processNext();

    // A publish batch that left the queue for good settles its ads and lets the throttle start what comes next.
    if (finalJob && !requeued) await onPublishJobFinished(finalJob);

    // Restart ALL messaging sessions stopped by bot jobs (multi-user safe)
    if (!isQueueBusy()) releaseBrowserAndRetrySync();
  }
}

/** Wait for the post-job sync (never rejects) — at most POST_JOB_SYNC_WAIT_MS, a hanging fetch must not block the queue. */
async function waitForPostJobSync(sync: Promise<void>, job: import('@/types/bot').Job): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(true), POST_JOB_SYNC_WAIT_MS); });
  const late = await Promise.race([sync.then(() => false, () => false), timedOut]);
  clearTimeout(timer);
  if (late) {
    // Like the hook lines of the job log: leading newline (the bot's output ends without one) and local timestamp.
    const next = queue.length > 0 ? ' – der nächste Lauf startet trotzdem' : ' – der Abgleich läuft im Hintergrund weiter';
    job.output += `\n[Warteschlange] ${formatLogTimestamp()} Status-Abgleich läuft noch (> ${POST_JOB_SYNC_WAIT_MS / 1000} s)${next}`;
  }
}

/**
 * Periodically check if a running job has stalled (no output for `staleLimitMs`, which follows the bot's own result wait) or a job
 * paused for the user has waited longer than PAUSED_JOB_TIMEOUT_MS. Auto-cancels the job so the
 * global queue can advance. The workspace config is read once here, not on every tick.
 */
function startWatchdog(jobId: string, command: string, workspace: string): ReturnType<typeof setInterval> {
  let config: Record<string, unknown> | null = null;
  try {
    config = readMergedConfig(workspace);
  } catch {
    // Malformed config: the launch prep in the job reports it; the watchdog falls back to the default limit.
  }
  return setInterval(() => {
    const job = jobs.get(jobId);
    if (!job || (job.status !== 'running' && job.status !== 'waiting_for_user')) return;
    const paused = job.status === 'waiting_for_user';
    const limitMs = paused ? PAUSED_JOB_TIMEOUT_MS : staleLimitMs({ command, output: job.output, config });

    // Don't auto-cancel a job the user supervises in the VNC browser: with a VNC session whose window was seen recently (client heartbeat)
    // the silence is a manual login/CAPTCHA, not a hang; once the window closes (isVncWindowIdle → true) normal behaviour resumes.
    if (getVncSession(job.workspace) && !isVncWindowIdle(job.workspace, limitMs)) return;

    const lastOutput = job.last_output_at ? new Date(job.last_output_at).getTime() : 0;
    const silentMs = Date.now() - lastOutput;

    if (silentMs > limitMs) {
      const silentMin = Math.round(silentMs / 60000);
      const lastBotLine = paused ? '' : lastBotLineForNotice(job.output);
      job.output += paused
        ? `\n--- Job automatisch abgebrochen: keine Antwort auf die ${job.pause_reason === 'payment' ? 'Bezahlaufforderung' : 'Anmeldeaufforderung'} seit ${silentMin} Minuten ---\n`
        : `\n--- Job automatisch abgebrochen: kein Output seit ${silentMin} Minuten${lastBotLine ? ` (zuletzt: „${lastBotLine}“)` : ''} ---\n`;
      cancelJob(jobId);
    }
  }, WATCHDOG_INTERVAL_MS);
}

/**
 * Start the next queued job if available.
 */
function processNext(): void {
  if (queue.length === 0) return;
  if (isQueueBusy()) return;

  const next = queue.shift()!;
  const job = jobs.get(next.jobId);

  // Skip if job was cancelled while queued
  if (job && job.status !== 'queued') {
    processNext();
    return;
  }

  globalQueue.__botQueueRunning = next.jobId;
  if (job) {
    job.status = 'running';
    job.queue_position = undefined;
  }
  updateQueuePositions();
  executeAndAdvance(next.jobId, next.command, next.workspace);
}

/**
 * Update queue_position on all queued jobs.
 */
function updateQueuePositions(): void {
  for (let i = 0; i < queue.length; i++) {
    const job = jobs.get(queue[i].jobId);
    if (job) job.queue_position = i + 1;
  }
}
