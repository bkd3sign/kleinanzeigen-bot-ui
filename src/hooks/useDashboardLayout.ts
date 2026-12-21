'use client';

import { useCallback, useMemo, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { useToast } from '@/components/ui';
import { catalogFamilies } from '@/lib/dashboard/seen-widgets';
import { isStaleRevision, STALE_REVISION_TEXT } from '@/lib/api/stale-revision';
import { DEFAULT_LAYOUT, WIDGET_META } from '@/lib/dashboard/widget-meta';
import { layoutsEqual } from '@/lib/dashboard/layout';
import type { Layout } from '@/lib/dashboard/widget-types';

const QUERY_KEY = ['dashboard-layout'] as const;
const SAVE_KEY = ['dashboard-layout', 'save'] as const;
const LAYOUT_URL = '/api/dashboard/layout';

interface LayoutResponse {
  layout: Layout;
  /** Family ids the user has seen; absent from an answer that carries only the layout */
  seen_widgets?: string[];
  /** Version of the stored arrangement; absent from a request */
  revision?: number;
}

type SaveRequest = Pick<LayoutResponse, 'layout' | 'seen_widgets'>;

interface DashboardLayoutState {
  layout: Layout;
  /** Families of the catalog the user has not seen yet (none while loading or when the server sends no list) */
  unseen: string[];
  isLoading: boolean;
  /** Loading failed and nothing is shown but the default: editing would overwrite the stored arrangement */
  isError: boolean;
  /** A save is on its way to the server */
  isSaving: boolean;
  /** Store `next` (and mark the whole catalog seen when `markSeen`); `onSaved` runs once the server has it (at once when nothing changed) */
  save: (next: Layout, onSaved?: () => void, markSeen?: boolean) => void;
}

/**
 * The user's widget arrangement. `save` shows the change at once; saves go out one after another, and only the
 * answer to the newest one updates the board, so a slow earlier answer never undoes a newer change.
 */
export function useDashboardLayout(): DashboardLayoutState {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  // Version of the stored arrangement this tab last saw; each save carries it forward, so one tab's rapid saves never clash
  const revision = useRef<number | undefined>(undefined);
  const { data, isLoading, isError } = useQuery<LayoutResponse>({
    queryKey: QUERY_KEY,
    queryFn: async () => {
      const answer = await api.get<LayoutResponse>(LAYOUT_URL);
      // An answer that overtakes a save in flight would hand back a version the save is about to replace
      if (typeof answer.revision === 'number' && queryClient.isMutating({ mutationKey: SAVE_KEY }) === 0) revision.current = answer.revision;
      return answer;
    },
    staleTime: 30_000,
  });

  // The mutation itself still counts as pending inside its callbacks
  const isNewestSave = () => queryClient.isMutating({ mutationKey: SAVE_KEY }) === 1;

  const { mutate, isPending } = useMutation<LayoutResponse, Error, SaveRequest>({
    mutationKey: SAVE_KEY,
    scope: { id: 'dashboard-layout' },
    mutationFn: (request) => api.put(LAYOUT_URL, { ...request, expectedRevision: revision.current }),
    onMutate: async ({ layout, seen_widgets }) => {
      await queryClient.cancelQueries({ queryKey: QUERY_KEY });
      const previous = queryClient.getQueryData<LayoutResponse>(QUERY_KEY);
      queryClient.setQueryData<LayoutResponse>(QUERY_KEY, { layout, seen_widgets: seen_widgets ?? previous?.seen_widgets });
    },
    onSuccess: (stored) => {
      if (typeof stored.revision === 'number') revision.current = stored.revision;
      if (isNewestSave()) queryClient.setQueryData<LayoutResponse>(QUERY_KEY, stored);
    },
    // The board may show a state that was never stored (an earlier failed save), so it reloads what the server has
    onError: (error) => {
      toast('error', isStaleRevision(error) ? STALE_REVISION_TEXT : 'Anordnung konnte nicht gespeichert werden');
      if (isNewestSave()) queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });

  const save = useCallback((next: Layout, onSaved?: () => void, markSeen = false) => {
    const current = queryClient.getQueryData<LayoutResponse>(QUERY_KEY);
    if (current && !markSeen && layoutsEqual(current.layout, next)) {
      onSaved?.();
      return;
    }
    const request: SaveRequest = markSeen ? { layout: next, seen_widgets: catalogFamilies(WIDGET_META) } : { layout: next };
    mutate(request, onSaved ? { onSuccess: onSaved } : undefined);
  }, [mutate, queryClient]);
  const unseen = useMemo(() => {
    if (!data?.seen_widgets) return [];
    const seen = new Set(data.seen_widgets);
    return catalogFamilies(WIDGET_META).filter((family) => !seen.has(family));
  }, [data?.seen_widgets]);
  return { layout: data?.layout ?? DEFAULT_LAYOUT, unseen, isLoading, isError: isError && !data, isSaving: isPending, save };
}
