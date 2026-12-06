import type { Job, JobStatus } from '@/types/bot';

/** Buckets of the history filter: finished fine, still running/queued, paused until the user acts, failed. */
export type JobGroup = 'success' | 'active' | 'action' | 'error';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Single statuses inside each group, in filter order (the sub-pills under a group). */
export const GROUP_STATUSES: Record<JobGroup, readonly JobStatus[]> = {
  success: ['completed'],
  active: ['running', 'queued'],
  action: ['mfa_required', 'login_required', 'waiting_for_user'],
  error: ['failed', 'completed_with_errors'],
};

export function jobGroup(status: JobStatus): JobGroup {
  if (status === 'completed') return 'success';
  if (status === 'failed' || status === 'completed_with_errors') return 'error';
  if (status === 'mfa_required' || status === 'login_required' || status === 'waiting_for_user') return 'action';
  return 'active';
}

export interface JobSummaryData {
  total: number;
  active: number;
  /** Jobs paused until the user acts (MFA code, login). */
  action: number;
  errors: number;
  /** Share of finished jobs that completed without errors, 0–100; null while nothing has finished. */
  successRate: number | null;
  /** ISO start time of the newest job, null for an empty list. */
  lastStartedAt: string | null;
}

export function summarizeJobs(jobs: readonly Job[]): JobSummaryData {
  let active = 0;
  let action = 0;
  let errors = 0;
  let success = 0;
  let last: string | null = null;
  let lastTime = -Infinity;
  for (const job of jobs) {
    const group = jobGroup(job.status);
    if (group === 'active') active += 1;
    else if (group === 'action') action += 1;
    else if (group === 'error') errors += 1;
    else success += 1;
    const t = new Date(job.started_at).getTime();
    if (t > lastTime) {
      lastTime = t;
      last = job.started_at;
    }
  }
  const finished = success + errors;
  return {
    total: jobs.length,
    active,
    action,
    errors,
    successRate: finished === 0 ? null : (success / finished) * 100,
    lastStartedAt: last,
  };
}

/** „gerade eben“ / „vor 5 Min“ / „vor 3 Std“ / „vor 2 Tagen“ for an ISO time; empty for an unparsable one. */
export function formatRelativeTime(iso: string, now: number = Date.now()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const age = Math.max(0, now - t);
  if (age < MINUTE_MS) return 'gerade eben';
  if (age < HOUR_MS) return `vor ${Math.floor(age / MINUTE_MS)} Min`;
  if (age < DAY_MS) return `vor ${Math.floor(age / HOUR_MS)} Std`;
  const days = Math.floor(age / DAY_MS);
  return `vor ${days} ${days === 1 ? 'Tag' : 'Tagen'}`;
}
