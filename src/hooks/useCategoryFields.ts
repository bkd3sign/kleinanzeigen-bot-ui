'use client';

import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { useJob } from '@/hooks/useJobs';
import type { Job } from '@/types/bot';
import type { CategoryFieldsEntry } from '@/types/category-fields';

/** Where loading a category's fields from Kleinanzeigen stands. */
export type LiveFieldsPhase = 'idle' | 'starting' | 'queued' | 'running' | 'waiting' | 'error';

// The post-job hook marks the job right after it ended; without a mark after this long the result counts as unreadable.
const HOOK_GRACE_MS = 6000;
const INCOMPLETE = 'Die Antwort war unvollständig.';

const isNotFound = (err: unknown): boolean => typeof err === 'object' && err !== null && (err as { status?: unknown }).status === 404;

/** What a job of the `fields` run means for the form; null while there is none. `hookLate`: the post-job mark did not come in time. */
export function phaseOfJob(job: Job | undefined, hookLate: boolean): { phase: LiveFieldsPhase; error?: string } | null {
  if (!job) return null;
  if (job.status === 'queued') return { phase: 'queued' };
  if (job.status === 'running') return { phase: 'running' };
  // The bot paused at a login wall and waits for the user in the browser window.
  if (job.status === 'waiting_for_user') return { phase: 'waiting' };
  if (job.status === 'completed') {
    if (job.fields_saved === false || (job.fields_saved === undefined && hookLate)) return { phase: 'error', error: INCOMPLETE };
    return job.fields_saved ? null : { phase: 'running' };
  }
  if (job.status === 'mfa_required' || job.status === 'login_required') {
    return { phase: 'error', error: `Der Bot braucht eine Anmeldung bei Kleinanzeigen (Job ${job.job_id}) – unter Jobs fortsetzen.` };
  }
  return { phase: 'error', error: `Der Bot-Lauf ist fehlgeschlagen (Job ${job.job_id}).` };
}

/**
 * Fields of a category the catalog lacks: the workspace's stored result of the bot's `fields` command, and `load()` to run it
 * again. The job waits in the bot queue like every other run; the phase says whether it waits, runs or failed.
 */
export function useCategoryFields(category: string) {
  const queryClient = useQueryClient();
  const queryKey = ['category-fields', category];
  const stored = useQuery<CategoryFieldsEntry | null>({
    queryKey,
    queryFn: () => api.get<CategoryFieldsEntry>(`/api/ads/category-fields?category=${encodeURIComponent(category)}`)
      .catch((err: unknown) => { if (isNotFound(err)) return null; throw err; }),
    enabled: !!category,
    staleTime: 60_000,
  });

  const [jobId, setJobId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [hookLate, setHookLate] = useState(false);
  const { data: job } = useJob(jobId);

  const awaitingHook = job?.status === 'completed' && job.fields_saved === undefined;
  useEffect(() => {
    if (!awaitingHook) return;
    const timer = setTimeout(() => setHookLate(true), HOOK_GRACE_MS);
    return () => clearTimeout(timer);
  }, [awaitingHook]);

  // Stored: show the new result, then end the run's phase (not before, or the load button flashes up in between).
  const saved = job?.fields_saved === true;
  useEffect(() => {
    if (!saved) return;
    let current = true;
    void queryClient.invalidateQueries({ queryKey: ['category-fields', category] }).finally(() => { if (current) setJobId(null); });
    return () => { current = false; };
  }, [saved, category, queryClient]);

  const load = useCallback(async () => {
    setStartError(null);
    setHookLate(false);
    setStarting(true);
    try {
      const started = await api.post<Job>('/api/bot/fields', { category, verbose: true });
      setJobId(started.job_id);
    } catch (err) {
      setStartError((err as Error).message);
    } finally {
      setStarting(false);
    }
  }, [category]);

  const fromJob = phaseOfJob(job, hookLate);
  const phase: LiveFieldsPhase = starting ? 'starting' : startError ? 'error' : fromJob?.phase ?? 'idle';
  const error = startError ?? fromJob?.error ?? null;
  return { entry: stored.data ?? null, loadingStored: stored.isLoading, phase, error, load };
}
