'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import type { Schedule } from '@/types/bot';

/** The workspace's schedules with their next/last run. */
export function useSchedules() {
  return useQuery<{ schedules: Schedule[] }>({
    queryKey: ['schedules'],
    queryFn: () => api.get('/api/schedules'),
    staleTime: 30_000,
  });
}
