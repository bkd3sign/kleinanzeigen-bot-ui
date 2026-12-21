import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { AD_STATS_QUERY_KEY } from '@/hooks/useAdStats';
import type { RefreshResponse } from '@/types/stats';

/**
 * The one client refresh of the live Kleinanzeigen data (`POST /api/stats/refresh`) — „Aktualisieren“ and the sync
 * before the quota dialog. A sync changes the stats (quota, end dates) AND the ad list (online ids, `active` flags), so
 * both are reloaded; the stats are awaited (the dialog reads them next), the list reloads in the background.
 */
export async function refreshLiveData(queryClient: QueryClient): Promise<RefreshResponse> {
  const response = await api.post<RefreshResponse>('/api/stats/refresh');
  void queryClient.invalidateQueries({ queryKey: ['ads'] });
  // The dashboard and the quota views read the same sync: reload them next to the stats.
  void queryClient.invalidateQueries({ queryKey: ['data'] });
  await queryClient.invalidateQueries({ queryKey: AD_STATS_QUERY_KEY });
  return response;
}
