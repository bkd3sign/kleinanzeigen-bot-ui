'use client';

import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import type { AdminStorage, OwnStorage } from '@/types/storage';

/** The measurement runs in the background on the server: ask again every two seconds until it is there. */
const MEASURING_POLL_MS = 2_000;
/** Upper bound of polls per overview (about two minutes); a stuck measurement never polls forever. */
const MAX_POLLS = 60;

/** Whether to ask again: only while something is underway, not after a failure, an error or too many tries. */
function keepPolling(waiting: boolean, query: { state: { dataUpdateCount: number; status: string } }): boolean {
  return waiting && query.state.status !== 'error' && query.state.dataUpdateCount < MAX_POLLS;
}

/** The caller's own storage overview. */
export function useOwnStorage(enabled = true) {
  return useQuery<OwnStorage>({
    queryKey: ['storage', 'own'],
    queryFn: () => api.get('/api/data/history'),
    enabled,
    staleTime: 30_000,
    refetchInterval: (query) => {
      const data = query.state.data;
      const waiting = !data || (!data.failed && (data.measuring || data.size === null));
      return keepPolling(waiting, query) ? MEASURING_POLL_MS : false;
    },
  });
}

/** Overview of every user (admins). */
export function useAdminStorage(enabled = true) {
  return useQuery<AdminStorage>({
    queryKey: ['storage', 'admin'],
    queryFn: () => api.get('/api/admin/storage'),
    enabled,
    staleTime: 30_000,
    refetchInterval: (query) => {
      const data = query.state.data;
      const waiting = !data
        || (!data.sharedFailed && (data.measuringShared || data.shared === null))
        || data.users.some((u) => !u.failed && (u.measuring || u.size === null));
      return keepPolling(waiting, query) ? MEASURING_POLL_MS : false;
    },
  });
}

/** After a delete, a cleanup or a refresh: both overviews show the new state. */
export function invalidateStorage(queryClient: QueryClient): void {
  queryClient.invalidateQueries({ queryKey: ['storage'] });
}
