'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BOT_COMMANDS_QUERY_KEY } from '@/hooks/useBotCommands';
import type { Job } from '@/types/bot';

const ACTIVE_STATUSES = new Set(['queued', 'running', 'waiting_for_user']);
// The server's post-job KA sync runs asynchronously (seconds) — reload once more after it.
const POST_SYNC_DELAY_MS = 6000;
// A job that started and finished between two polls is first seen already finished.
const RECENT_FINISH_MS = 15000;

/**
 * Reload ads + KA stats whenever a bot job finishes, so badges and the ⋮ menu reflect the
 * new state (e.g. "Reserviert") immediately instead of after the stats cache goes stale.
 * Also refreshes the installed-bot capabilities (a finished bot update adds commands).
 */
export function useRefreshOnJobFinish(jobs: Job[] | undefined): void {
  const queryClient = useQueryClient();
  const previous = useRef<Map<string, string> | null>(null);
  const timer = useRef<number | undefined>(undefined);

  // Clear a pending post-sync reload only on unmount — the jobs poll re-runs the effect below.
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (!jobs) return;
    const seen = previous.current;
    const next = new Map(jobs.map((j) => [j.job_id, j.status] as const));
    previous.current = next;
    if (!seen) return; // first load: nothing has "just" finished

    const finished = jobs.some((job) => {
      if (ACTIVE_STATUSES.has(job.status)) return false;
      const before = seen.get(job.job_id);
      if (before) return ACTIVE_STATUSES.has(before);
      return !!job.finished_at && Date.now() - new Date(job.finished_at).getTime() < RECENT_FINISH_MS;
    });
    if (!finished) return;

    const refresh = () => {
      queryClient.invalidateQueries({ queryKey: ['ads'] });
      queryClient.invalidateQueries({ queryKey: ['ad-stats'] });
    };
    refresh();
    queryClient.invalidateQueries({ queryKey: BOT_COMMANDS_QUERY_KEY });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(refresh, POST_SYNC_DELAY_MS);
  }, [jobs, queryClient]);
}
