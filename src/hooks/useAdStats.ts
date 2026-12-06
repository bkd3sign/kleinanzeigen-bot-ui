'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { DEFERRED_RETRY_MS } from '@/lib/stats/sync-labels';
import type { StatsResponse } from '@/types/stats';

export const AD_STATS_QUERY_KEY = ['ad-stats'] as const;

// While the server syncs in the background the answer says so; look again until it is done.
// refetchInterval keeps running after a failed poll, so a restart mid-sync cannot freeze the page.
const POLL_WHILE_SYNCING_MS = 3000;

export function useAdStats() {
  return useQuery<StatsResponse>({
    queryKey: AD_STATS_QUERY_KEY,
    queryFn: () => api.get('/api/stats'),
    staleTime: 60_000,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (data?.syncing) return POLL_WHILE_SYNCING_MS;
      // A deferred sync is retried on the server (queue drained, login window closed): look again at that pace.
      return data?.sync_status === 'deferred' ? DEFERRED_RETRY_MS : false;
    },
  });
}
