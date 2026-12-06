'use client';

import { useMemo } from 'react';
import { useAdStats } from '@/hooks/useAdStats';
import { useCatalog } from '@/hooks/useCatalog';
import { CONSUMER_GOODS_BUCKET } from '@/lib/ads/insertion-fee';
import { buildQuotaView, type QuotaView } from '@/lib/ads/quota-view';
import type { Catalog } from '@/types/catalog';

/**
 * The account's ad quota for the dashboard card, the status bar and the ad form: the last synced usage with the limit
 * of the catalog. `view` is null without quota data (nothing is shown then). The catalog (large file) only loads when
 * there is a limited bucket to give a limit to.
 */
export function useQuota(): { view: QuotaView | null; catalog: Catalog | null } {
  const { data } = useAdStats();
  const quota = data?.quota;
  const needsCatalog = !!quota?.buckets.some((b) => b.bucket === CONSUMER_GOODS_BUCKET);
  const catalog = useCatalog(needsCatalog);
  // No view until the catalog is there: without it the limited bucket would flash as a plain count and then change.
  const view = useMemo(() => (needsCatalog && !catalog ? null : buildQuotaView(quota, catalog)), [quota, catalog, needsCatalog]);
  return { view, catalog };
}
