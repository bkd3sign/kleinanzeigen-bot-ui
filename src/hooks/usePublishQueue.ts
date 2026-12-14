'use client';

import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import type { PublishQueueState, PublishQueuesOverviewData } from '@/types/publish-queue';

const PUBLISH_QUEUE_POLL_MS = 30_000;

/** The own publish queue: what waits, why, and when the next batch starts. Polls, and refetches when the window gets focus. */
export function usePublishQueue() {
  return useQuery<PublishQueueState>({
    queryKey: ['publish-queue'],
    queryFn: () => api.get('/api/publish-queue'),
    refetchInterval: PUBLISH_QUEUE_POLL_MS,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  });
}

/** Every account's queue (admins): counts and times only. */
export function useAdminPublishQueues(enabled = true) {
  return useQuery<PublishQueuesOverviewData>({
    queryKey: ['publish-queue', 'admin'],
    queryFn: () => api.get('/api/admin/publish-queues'),
    refetchInterval: PUBLISH_QUEUE_POLL_MS,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
    enabled,
  });
}

/** After anything that changes the queue (a publish request, resume, clear): the queue, the jobs and the ads list show the new state. */
export function invalidatePublishQueue(queryClient: QueryClient): void {
  queryClient.invalidateQueries({ queryKey: ['publish-queue'] });
  queryClient.invalidateQueries({ queryKey: ['jobs'] });
  queryClient.invalidateQueries({ queryKey: ['ads'] });
}
