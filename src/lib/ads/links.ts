/**
 * Editor URL of an ad file (workspace-relative, as the ads API returns it). With a job ID the
 * editor shows that run's issue for the ad at the affected field.
 */
export function adEditHref(file: string, jobId?: string): string {
  const params = new URLSearchParams({ file });
  if (jobId) params.set('job', jobId);
  return `/ads/edit?${params}`;
}
