'use client';

import { useMemo } from 'react';
import { useAds } from '@/hooks/useAds';
import { useData } from '@/hooks/useData';
import { useNow } from '@/hooks/useNow';
import { countedAds } from '@/lib/dashboard/counted-ads';
import { weekPlan } from '@/lib/dashboard/week-plan';
import type { DashboardData } from '@/components/dashboard/widgets/types';
import type { CurrentStats } from '@/types/stats';

/** What every dashboard widget reads, computed once per page; `isLoading` while the ads load. */
export function useDashboardData(): { data: DashboardData; isLoading: boolean } {
  const { data: adsData, isLoading } = useAds();
  const ads = useMemo(() => adsData?.ads ?? [], [adsData]);
  const { data: stats } = useData<CurrentStats>('ad-stats', 'current');
  const now = useNow();

  const adNames = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const ad of ads) {
      if (ad.id != null) map[String(ad.id)] = ad.title;
    }
    return map;
  }, [ads]);

  const plan = useMemo(() => weekPlan(ads, stats, new Date(now)), [ads, stats, now]);
  // Figures come from active and reserved ads only; drafts, orphaned, deactivated and expired ads would inflate them.
  // The task list shows only those ads too; the week plan and the status chart keep every ad.
  const counted = useMemo(() => countedAds(ads, stats), [ads, stats]);

  const data = useMemo<DashboardData>(() => ({ ads, stats, counted, plan, adNames }), [ads, stats, counted, plan, adNames]);
  return { data, isLoading };
}
