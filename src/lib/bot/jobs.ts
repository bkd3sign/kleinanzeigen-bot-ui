import crypto from 'crypto';
import type { Job } from '@/types/bot';
import { enqueueJob, dequeueJob, forceAdvanceQueue, cancelPendingRetry } from '@/lib/bot/queue';
import { getUserLabelMap } from '@/lib/yaml/users';
import { ApiError } from '@/lib/security/validation';
import { toNFC } from '@/lib/images/normalize';
import { notifySkippedRun, type SkipReason } from '@/lib/push/messages';
import { reasonOf } from '@/lib/log/reason';
import { onPublishJobFinished } from '@/lib/publish-throttle/runtime';

const MAX_JOBS = 1000;

// In-memory job store — survives HMR via globalThis
const globalJobs = globalThis as unknown as { __jobs?: Map<string, Job> };
if (!globalJobs.__jobs) {
  globalJobs.__jobs = new Map();
}
export const jobs: Map<string, Job> = globalJobs.__jobs;

// Store process references for cancellation (server-side only)
const globalProcs = globalThis as unknown as { __jobProcs?: Map<string, number> };
if (!globalProcs.__jobProcs) {
  globalProcs.__jobProcs = new Map();
}
export const jobPids: Map<string, number> = globalProcs.__jobProcs;

/**
 * Return copies of jobs with a display-ready `user_label` (the current email) resolved from the frozen workspace id; the id itself stays
 * untouched. `files` leave the server NFC-normalized (like every path in a response); the stored job keeps the on-disk form, which the bot's glob needs.
 */
export function withUserLabels(list: Job[]): Job[] {
  const labels = getUserLabelMap();
  return list.map((job) => ({
    ...job,
    user_label: labels[job.user_id] ?? job.user_id,
    ...(job.files ? { files: job.files.map(toNFC) } : {}),
  }));
}

/**
 * Single-job variant of withUserLabels().
 */
export function withUserLabel(job: Job): Job {
  return withUserLabels([job])[0];
}

/**
 * Generate a unique job ID with optional prefix.
 */
export function generateJobId(prefix: string = 'job'): string {
  const now = new Date();
  const ts = now.toISOString().replace(/[-:T]/g, '').slice(0, 15);
  const hex = crypto.randomBytes(3).toString('hex');
  return `${prefix}_${ts}_${hex}`;
}

/**
 * Remove oldest completed/failed jobs when exceeding MAX_JOBS limit.
 */
export function cleanupJobs(): void {
  // Evict oldest-first, but skip (not stop at) entries that must be kept: running jobs and jobs waiting out a delayed profile-lock retry (retry_at set).
  let removedThisPass = true;
  while (jobs.size > MAX_JOBS && removedThisPass) {
    removedThisPass = false;
    for (const [key, job] of jobs) {
      if (jobs.size <= MAX_JOBS) break;
      if (job.status !== 'running' && job.status !== 'queued' && !job.retry_at) {
        jobs.delete(key);
        removedThisPass = true;
      }
    }
  }
}

/**
 * Whether a bot job is currently running for the given workspace, including one paused at a
 * login wall (waiting_for_user). Used to keep the VNC display alive while the bot's visible
 * browser runs on it: tearing the session down mid-run would kill that browser.
 */
export function isWorkspaceJobRunning(workspace: string): boolean {
  return runningJob(workspace) !== undefined;
}

/** CDP port of the running/paused bot browser (reported by the bot), e.g. to paste into it. */
export function runningJobCdpPort(workspace: string): number | undefined {
  return runningJob(workspace)?.cdp_port;
}

function runningJob(workspace: string): Job | undefined {
  for (const job of jobs.values()) {
    if (job.workspace === workspace && (job.status === 'running' || job.status === 'waiting_for_user')) return job;
  }
  return undefined;
}

/**
 * Whether the most recent job of the workspace is waiting for a manual login.
 * Uses the newest job (by started_at) so a successful re-run clears the state:
 * the fresh running/queued job becomes newest and login is no longer required.
 */
export function isWorkspaceLoginRequired(workspace: string): boolean {
  let newest: Job | undefined;
  for (const job of jobs.values()) {
    if (job.workspace !== workspace) continue;
    if (!newest || job.started_at > newest.started_at) newest = job;
  }
  // Both states need the user to act in the VNC browser, so both keep the "Chrome öffnen"
  // controls visible: login_required (job ended, needs a retry) and waiting_for_user
  // (job paused live at the login/CAPTCHA wall).
  return newest?.status === 'login_required' || newest?.status === 'waiting_for_user';
}

/** Max jobs one user may have waiting (queued, not yet running) in the global bot queue. */
export const MAX_QUEUED_JOBS_PER_USER = 5;

function assertQueueCapacity(userId: string): void {
  let queued = 0;
  for (const job of jobs.values()) {
    if (job.status === 'queued' && job.user_id === userId) queued++;
  }
  if (queued >= MAX_QUEUED_JOBS_PER_USER) {
    throw new ApiError(
      429,
      `Zu viele wartende Jobs (maximal ${MAX_QUEUED_JOBS_PER_USER}). Bitte warte, bis die Warteschlange abgearbeitet ist.`,
    );
  }
}

/**
 * Create a job and enqueue it: it starts immediately if no other job runs, else waits with status 'queued'.
 * `files`: workspace-relative ad files of a partial publish, stored so a repeat never falls back to all new ads. `log`: lines for the top
 * of the job log. `ignoreQuota`: the quota override, kept for a repeat of the job; the fee override is never stored (every repeat asks again).
 * `exemptFromCap`: a batch the publish queue released is not the user's own request, so the per-user queue cap does not apply.
 */
export function startJob(
  command: string,
  workspace: string,
  userId: string = '',
  scheduledBy?: string,
  forceVisible: boolean = false,
  options: { files?: string[]; log?: string[]; ignoreQuota?: boolean; exemptFromCap?: boolean } = {},
): Job {
  if (!options.exemptFromCap) assertQueueCapacity(userId);
  cleanupJobs();

  const jobId = generateJobId(scheduledBy ? 'sched' : 'job');
  const startLog = options.log?.length ? `${options.log.join('\n')}\n` : undefined;
  const job: Job = {
    job_id: jobId,
    command,
    status: 'queued',
    started_at: new Date().toISOString(),
    output: startLog ?? '',
    start_log: startLog,
    user_id: userId,
    workspace,
    scheduled_by: scheduledBy,
    force_visible: forceVisible || undefined,
    files: options.files?.length ? options.files : undefined,
    ignore_quota: options.ignoreQuota || undefined,
  };

  jobs.set(jobId, job);

  // Enqueue — the queue decides whether to start immediately or wait
  enqueueJob(jobId, command, workspace);

  return job;
}

/**
 * A job that never ran: the scheduler skipped it (e.g. the publish quota is full). It shows up in the job list
 * as skipped (neither an error nor a warning) with `message` as its whole log.
 */
export function recordSkippedJob(command: string, workspace: string, userId: string, scheduledBy: string, message: string, reason: SkipReason): Job {
  cleanupJobs();
  const now = new Date().toISOString();
  const job: Job = {
    job_id: generateJobId('sched'),
    command,
    status: 'skipped',
    started_at: now,
    finished_at: now,
    exit_code: 0,
    output: `${message}\n`,
    user_id: userId,
    workspace,
    scheduled_by: scheduledBy,
  };
  jobs.set(job.job_id, job);
  try { notifySkippedRun(job, reason); } catch (err) { console.warn('[jobs] push failed:', reasonOf(err)); }
  return job;
}

/** cancelJob answers at once; the publish queue settles the cancelled batch right after (the call itself never rejects). */
function settleCancelled(job: Job): void {
  onPublishJobFinished(job).catch((err) => console.warn('[jobs] publish queue settle failed:', reasonOf(err)));
}

/**
 * Cancel a running or queued job.
 */
export function cancelJob(jobId: string): boolean {
  const job = jobs.get(jobId);
  if (!job) return false;

  // Clear any pending delayed profile-lock retry so it can't re-queue after cancellation.
  cancelPendingRetry(jobId);

  // Cancel queued job — remove from queue (also covers a job waiting out a delayed retry, which
  // sits in 'queued' but is not in the live queue; dequeueJob is then a harmless no-op).
  if (job.status === 'queued') {
    dequeueJob(jobId);
    job.status = 'failed';
    job.exit_code = -1;
    job.output += '--- Job aus Warteschlange entfernt ---\n';
    job.finished_at = new Date().toISOString();
    job.queue_position = undefined;
    job.retry_at = undefined;
    settleCancelled(job);
    return true;
  }

  // A job waiting for an MFA code has no process left; cancelling it ends it and frees its ads for the publish queue.
  if (job.status === 'mfa_required') {
    job.status = 'failed';
    job.mfa_required = false;
    job.exit_code = -1;
    job.output += '\n--- Job abgebrochen ---\n';
    job.finished_at = new Date().toISOString();
    settleCancelled(job);
    return true;
  }

  // Cancel a running OR paused job — force-kill the process. A waiting_for_user job is paused
  // on stdin (ainput) inside its live PTY, so it has a real process to kill and holds the queue
  // slot; without this it could never be cancelled and would block the queue forever.
  if (job.status !== 'running' && job.status !== 'waiting_for_user') return false;

  // Mark job as cancelled immediately so the UI updates
  job.output += '\n--- Job abgebrochen ---\n';
  job.status = 'failed';
  job.waiting_for_user = false;
  job.pause_reason = undefined;
  job.exit_code = -1;
  job.finished_at = new Date().toISOString();

  const pid = jobPids.get(jobId);
  jobPids.delete(jobId);

  if (!pid) {
    // No PID registered — force-advance queue so it doesn't stay blocked
    forceAdvanceQueue(jobId);
    return true;
  }

  // Kill entire process group (negative PID) to include chromium child processes
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    // Process group already gone — try single PID as fallback
    try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
    forceAdvanceQueue(jobId);
    return true;
  }

  // SIGKILL fallback: if SIGTERM is ignored, force-kill after 3 seconds
  setTimeout(() => {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
    }
  }, 3000);

  return true;
}

/**
 * Cancel every queued, running or paused job of a user (and any job in the given workspace).
 * Used when the user is deleted so nothing keeps running against a removed workspace.
 */
export function cancelJobsForUser(userId: string, workspace?: string): number {
  let cancelled = 0;
  for (const job of [...jobs.values()]) {
    const mine = job.user_id === userId || (workspace !== undefined && job.workspace === workspace);
    if (!mine) continue;
    if (job.status !== 'queued' && job.status !== 'running' && job.status !== 'waiting_for_user') continue;
    if (cancelJob(job.job_id)) cancelled++;
  }
  return cancelled;
}
