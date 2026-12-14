'use client';

import { useMemo } from 'react';
import { useAdStats } from '@/hooks/useAdStats';
import { useCatalog } from '@/hooks/useCatalog';
import { GENERAL_QUOTA_BUCKETS } from '@/lib/ads/insertion-fee';
import { buildQuotaView, type QuotaView } from '@/lib/ads/quota-view';
import type { Catalog } from '@/types/catalog';

/**
 * The account's ad quota for the dashboard card, the status bar and the ad form: the last synced usage with the limit
 * of the catalog. `view` is null without quota data and while `loading` the catalog. The catalog (large file) only loads
 * when there is a general bucket to give the shared limit to.
 */
export function useQuota(): { view: QuotaView | null; catalog: Catalog | null; loading: boolean } {
  const { data } = useAdStats();
  const quota = data?.quota;
  const needsCatalog = !!quota?.buckets.some((b) => GENERAL_QUOTA_BUCKETS.has(b.bucket));
  const catalog = useCatalog(needsCatalog);
  const loading = needsCatalog && !catalog;
  // No view until the catalog is there: without it the limited bucket would flash as a plain count and then change.
  const view = useMemo(() => (loading ? null : buildQuotaView(quota, catalog)), [quota, catalog, loading]);
  return { view, catalog, loading };
}
