import type { JobStatus } from '@/types/bot';

export type JobStatusVariant = 'success' | 'danger' | 'running' | 'warning' | 'muted';

/** Badge/dot variant of a job status; only `running` is "running", waiting states are warnings. */
export function jobStatusVariant(status: JobStatus): JobStatusVariant {
  if (status === 'completed') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'running') return 'running';
  if (status === 'skipped') return 'muted';
  return 'warning';
}
