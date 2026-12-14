import type { Job, JobStatus } from '@/types/bot';
import { localClock } from '@/lib/format-date';

/**
 * English label for a job status — full form, for places with room (e.g. the job detail modal header). Every status text/badge uses this
 * (or jobStatusShortLabel); labels are English, matching the bot CLI status vocabulary. A queued job waiting out a delayed profile-lock
 * retry (retryAt set, not yet in the live queue) reads as "retry at HH:MM".
 */
export function jobStatusLabel(status: JobStatus, queuePosition?: number, retryAt?: string): string {
  switch (status) {
    case 'queued': {
      if (queuePosition) return `queued (#${queuePosition})`;
      const clock = localClock(retryAt);
      return clock ? `retry at ${clock}` : 'queued';
    }
    case 'running': return 'running';
    case 'completed': return 'completed';
    case 'completed_with_errors': return 'completed with errors';
    case 'failed': return 'failed';
    case 'login_required': return 'login required';
    case 'mfa_required': return 'mfa required';
    case 'waiting_for_user': return 'waiting for user';
    case 'skipped': return 'skipped';
  }
}

/**
 * Compact English label for tight badges (job pill, tables, schedule status) where the
 * full label would overflow into adjacent text. Same status values, shorter wording.
 */
export function jobStatusShortLabel(status: JobStatus, queuePosition?: number, retryAt?: string): string {
  switch (status) {
    case 'queued': {
      if (queuePosition) return `#${queuePosition}`;
      const clock = localClock(retryAt);
      return clock ? `retry ${clock}` : 'queued';
    }
    case 'running': return 'running';
    case 'completed': return 'completed';
    case 'completed_with_errors': return 'with errors';
    case 'failed': return 'failed';
    case 'login_required': return 'login';
    case 'mfa_required': return 'MFA';
    case 'waiting_for_user': return 'waiting';
    case 'skipped': return 'skipped';
  }
}

/** German label of the skipped state in German UI text (filter chip, tooltips); job badges use the bot vocabulary. */
export const SKIPPED_LABEL_DE = 'Übersprungen';

/** Tooltip of a schedule's last-run time: skipped in German UI wording, otherwise the short job label. */
export function lastRunTitle(status: JobStatus | undefined): string {
  if (!status) return 'Letzte Ausführung';
  return `Letzte Ausführung – ${status === 'skipped' ? SKIPPED_LABEL_DE : jobStatusShortLabel(status)}`;
}

/**
 * Title for jobs paused for the user (job pill): the payment wording only when every paused job waits at the order form;
 * a login pause among them blocks the queue too and must stay visible.
 */
export function waitingTitle(jobs: Pick<Job, 'status' | 'pause_reason'>[]): string {
  const waiting = jobs.filter((j) => j.status === 'waiting_for_user');
  return waiting.length > 0 && waiting.every((j) => j.pause_reason === 'payment') ? 'Bezahlung verlangt' : 'Anmeldung erforderlich';
}
