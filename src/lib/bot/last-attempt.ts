import type { Job } from '@/types/bot';

/** Separates the current attempt's output from the appended previous-attempt error in the job log. */
export const PREVIOUS_ATTEMPT_MARKER = '\n\n--- [Vorheriger Versuch] ---';

/** Written into the job log when the user answers a paused job (login, captcha, payment) so a later decision can tell the wait was dealt with. */
export const RESUMED_LINE = '[Fortgesetzt] nach Benutzereingabe';

/**
 * The output of the job's LAST attempt only: lines of earlier runs (`run_output_start`) and an appended previous-attempt error are skipped, so a
 * decision on the final state is not tripped by text of an attempt that was already dealt with.
 */
export function lastAttemptOutput(job: Pick<Job, 'output' | 'run_output_start'>): string {
  return job.output.slice(job.run_output_start ?? 0).split(PREVIOUS_ATTEMPT_MARKER)[0];
}
