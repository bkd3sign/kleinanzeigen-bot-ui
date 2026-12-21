'use client';

import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { viewsReading } from '@/lib/store/views/reads';

export interface DataParams {
  range?: '30d' | '90d' | '1y';
}

/** Revisions are looked at once a minute; a changed one reloads the views of that dataset. */
export const REVISIONS_POLL_MS = 60_000;

/**
 * A view of a stored dataset, e.g. `useData('reputation', 'series', { range: '90d' })`. One query key per dataset,
 * view and parameters, so every place that shows the same data shares one request; the view reloads when the
 * dataset's revision changes (`useDataRevisions`) or the app invalidates `['data', name]`.
 */
export function useData<T>(name: string, view: string, params?: DataParams) {
  const query = params?.range ? `?range=${params.range}` : '';
  return useQuery<T>({
    queryKey: ['data', name, view, params],
    queryFn: () => api.get(`/api/data/${name}/${view}${query}`),
    staleTime: 15 * 60 * 1000,
    retry: 0,
  });
}

/**
 * Looks at the dataset revisions once a minute (and when the tab becomes visible again) and invalidates the views of
 * every dataset whose revision differs from the one seen before. Mount once, inside the signed-in app.
 */
export function useDataRevisions(): void {
  const queryClient = useQueryClient();
  const seen = useRef<Record<string, string> | null>(null);
  const firstPollAt = useRef<number | null>(null);
  const { data } = useQuery<Record<string, string>>({
    queryKey: ['data-revisions'],
    queryFn: () => {
      firstPollAt.current ??= Date.now();
      return api.get('/api/data/revisions');
    },
    refetchInterval: REVISIONS_POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: 0,
    retry: 0,
  });

  useEffect(() => {
    if (!data) return;
    const before = seen.current;
    seen.current = data;
    if (!before) {
      // Views loaded before the first look at the revisions may predate a write nobody told us about.
      const cutoff = firstPollAt.current ?? 0;
      queryClient.invalidateQueries({ queryKey: ['data'], predicate: (q) => q.state.dataUpdatedAt < cutoff });
      return;
    }
    for (const [name, revision] of Object.entries(data)) {
      if (before[name] === revision) continue;
      queryClient.invalidateQueries({ queryKey: ['data', name] });
      // A view that reads this dataset next to its own reloads too.
      for (const [dataset, view] of viewsReading(name)) queryClient.invalidateQueries({ queryKey: ['data', dataset, view] });
    }
  }, [data, queryClient]);
}
