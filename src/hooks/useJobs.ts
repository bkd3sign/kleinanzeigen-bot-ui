'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { invalidatePublishQueue } from '@/hooks/usePublishQueue';
import type { AdIssue, Job } from '@/types/bot';
import { makeQuotaDeps } from '@/lib/ads/quota-deps';
import { repeatWithQuota } from '@/lib/ads/quota-publish';

interface JobsResponse {
  jobs: Job[];
  total: number;
}

/** Jobs the load-more list of the job history asks for first and adds per click. */
export const JOBS_PAGE = 5;
/** Newest jobs `useJobs` asks for when no limit is given (badge, pending actions, header pill). */
export const JOBS_DEFAULT = 10;
/** The server never returns more than this. */
export const JOBS_MAX = 100;

/**
 * `mine`: only the signed-in user's jobs (admins otherwise get everyone's). `limit`: newest jobs asked for (server caps at 100).
 * `summary`: lean list without the log text and per-run details, for statistics that only read status, command and times.
 */
export function useJobs(status?: string, mine = false, limit = JOBS_DEFAULT, summary = false) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (mine) params.set('mine', '1');
  params.set('limit', String(limit));
  if (summary) params.set('summary', '1');

  return useQuery<JobsResponse>({
    queryKey: summary ? ['jobs', status, mine, limit, 'summary'] : ['jobs', status, mine, limit],
    queryFn: () => api.get(`/api/jobs?${params}`),
    refetchInterval: (query) => {
      // Poll faster when jobs are running, slower otherwise
      const jobs = query.state.data?.jobs ?? [];
      const hasActive = jobs.some((j) => j.status === 'running' || j.status === 'queued');
      return hasActive ? 3000 : 15000;
    },
  });
}

export function useCancelJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => api.post(`/api/jobs/${jobId}/cancel`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

/**
 * Re-run a job. A publish that hits a full quota opens the quota dialog; the mutation resolves with the new job, or with
 * null when the user declined there (callers must not report a start then).
 */
export function useRepeatJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => repeatWithQuota(jobId, makeQuotaDeps(queryClient)),
    onSuccess: () => {
      invalidatePublishQueue(queryClient);
    },
  });
}

/** Resume a job paused at a login/CAPTCHA wall (waiting_for_user) after signing in via VNC. */
export function useResumeJob() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => api.post<{ message: string }>('/api/bot/resume', { job_id: jobId }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['jobs'] });
    },
  });
}

export function useJob(jobId: string | null) {
  return useQuery<Job>({
    queryKey: ['job', jobId],
    queryFn: () => api.get(`/api/jobs/${jobId}`),
    enabled: !!jobId,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return 2000;
      if (data.status === 'running' || data.status === 'queued' || data.status === 'waiting_for_user') return 2000;
      // Poll a few more times after completion to catch post-job sync logs
      const finishedAt = data.finished_at ? new Date(data.finished_at).getTime() : 0;
      if (finishedAt && Date.now() - finishedAt < 5000) return 1000;
      return false;
    },
  });
}

/** One ad's issue from a finished run (the editor's ?job= link); null when the job is gone or the ad was fine. */
export function useAdIssue(jobId: string | null, file: string) {
  return useQuery<AdIssue | null>({
    queryKey: ['job-ad-issue', jobId, file],
    queryFn: async () => {
      const params = new URLSearchParams({ file });
      const res = await api.get<{ issue: AdIssue | null }>(`/api/jobs/${jobId}/ad-issue?${params}`);
      return res.issue;
    },
    enabled: !!jobId && !!file,
    staleTime: Infinity,
    retry: false,
  });
}
