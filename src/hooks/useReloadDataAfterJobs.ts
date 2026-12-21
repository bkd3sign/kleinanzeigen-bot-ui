'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useJobs } from '@/hooks/useJobs';

/** A bot run that just ended wrote its history entry (and often synced stats): the data views reload once no run is active. */
export function useReloadDataAfterJobs(): void {
  const { data } = useJobs();
  const queryClient = useQueryClient();
  const active = data?.jobs.some((j) => j.status === 'running' || j.status === 'queued');
  const wasActive = useRef(false);

  useEffect(() => {
    if (active === undefined) return;
    if (wasActive.current && !active) queryClient.invalidateQueries({ queryKey: ['data'] });
    wasActive.current = active;
  }, [active, queryClient]);
}
