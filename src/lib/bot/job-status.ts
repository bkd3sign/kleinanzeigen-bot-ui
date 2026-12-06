import type { JobStatus } from '@/types/bot';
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
    case 'waiting_for_user': return 'waiting for login';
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
  }
}
