// The real dependencies of the quota step (`quota-publish.ts`): stats through the query cache, the route calls,
// the catalog, the ad list and the dialog.

import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { AD_STATS_QUERY_KEY } from '@/hooks/useAdStats';
import { loadCatalog } from '@/lib/ads/category-attributes-client';
import { fetchRunAds } from '@/lib/ads/confirmations';
import { askFeeDialog } from '@/lib/ads/fee-dialog';
import type { FeeNotice } from '@/lib/ads/fee-rules';
import { askQuotaDialog } from '@/lib/ads/quota-dialog';
import type { PublishResponse, QuotaPublishDeps, QuotaRepeatDeps } from '@/lib/ads/quota-publish';
import type { Job } from '@/types/bot';
import { refreshLiveData } from '@/lib/stats/refresh-client';
import type { PublishQueueState } from '@/types/publish-queue';
import type { StatsResponse } from '@/types/stats';

/** A quota count this young is not fetched again for the next publish. */
const STATS_FRESH_MS = 10_000;

export function makeQuotaDeps(queryClient: QueryClient, onRefreshing?: () => void): QuotaPublishDeps & QuotaRepeatDeps {
  return {
    getStats: (fresh) => queryClient.fetchQuery({
      queryKey: AD_STATS_QUERY_KEY,
      queryFn: () => api.get<StatsResponse>('/api/stats'),
      staleTime: fresh ? 0 : STATS_FRESH_MS,
    }),
    refresh: async () => {
      await refreshLiveData(queryClient);
    },
    loadCatalog: () => loadCatalog().catch(() => null),
    loadAds: fetchRunAds,
    post: (body) => api.post<PublishResponse>('/api/bot/publish', body),
    postRepeat: (jobId, body) => api.post<PublishResponse>(`/api/jobs/${jobId}/repeat`, body),
    getJob: (jobId) => api.get<Job>(`/api/jobs/${jobId}`),
    loadFees: () => api.get<{ notices: Record<string, FeeNotice> }>('/api/ads/fees').then((r) => r.notices),
    ask: askQuotaDialog,
    askFees: askFeeDialog,
    now: Date.now,
    protectionOn: () => queryClient.fetchQuery({
      queryKey: ['publish-queue'],
      queryFn: () => api.get<PublishQueueState>('/api/publish-queue'),
      staleTime: STATS_FRESH_MS,
    }).then((queue) => queue.enabled),
    onRefreshing,
  };
}
