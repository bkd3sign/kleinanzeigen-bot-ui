'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import type { FeeNotice } from '@/lib/ads/fee-rules';

export interface AdFees {
  /** Fee notice per ad file (by the rules; cars are asked live only in the form check and the publish gate). */
  notices: Record<string, FeeNotice>;
  /** The files a publish would post anew: ads that are not online and published ads due for republishing. */
  targets: string[];
}

const NO_FEES: AdFees = { notices: {}, targets: [] };

/**
 * Fee notices and publish targets of the ad list. Under ['ads'] so every ads refresh (save, publish, sync, job end)
 * reloads it. Empty while loading, on error and when `enabled` is off (a template form needs none).
 */
export function useAdFees(enabled = true): AdFees {
  const { data } = useQuery<AdFees>({
    queryKey: ['ads', 'fees'],
    queryFn: () => api.get('/api/ads/fees'),
    staleTime: 30000,
    retry: false,
    enabled,
  });
  return data ?? NO_FEES;
}
