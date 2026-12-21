import { api } from '@/lib/api/client';
import type { AdStatsHistoryEntry } from '@/types/stats';

/** The recorded days of one ad over all its reposts, and the days it was published again. */
export interface AdHistory {
  /** Date → views, watchlist, messages. */
  history: Record<string, AdStatsHistoryEntry>;
  /** Days (`yyyy-mm-dd`) of the reposts. */
  reposts: string[];
}

/** The history of one ad as GET /api/stats/<id> answers it. */
export async function loadAdHistory(adId: string): Promise<AdHistory> {
  const data = await api.get<Partial<AdHistory>>(`/api/stats/${adId}`);
  return { history: data.history ?? {}, reposts: data.reposts ?? [] };
}
