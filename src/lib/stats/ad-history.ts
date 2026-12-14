import { api } from '@/lib/api/client';
import type { AdStatsHistoryEntry } from '@/types/stats';

/** The recorded day figures of one ad (date → views, watchlist, messages), as GET /api/stats/<id> stores them. */
export async function loadAdHistory(adId: string): Promise<Record<string, AdStatsHistoryEntry>> {
  const data = await api.get<{ history?: Record<string, AdStatsHistoryEntry> }>(`/api/stats/${adId}`);
  return data.history ?? {};
}
