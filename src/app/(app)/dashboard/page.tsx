'use client';

import { useMemo } from 'react';
import { useAds } from '@/hooks/useAds';
import { useAdStats } from '@/hooks/useAdStats';
import { useNow } from '@/hooks/useNow';
import { weekPlan } from '@/lib/dashboard/week-plan';
import { countedAds } from '@/lib/dashboard/counted-ads';
import { HeroSummary } from '@/components/dashboard/HeroSummary';
import { KpiRow } from '@/components/dashboard/KpiRow';
import { PriceProjection, hasProjection } from '@/components/dashboard/PriceProjection';
import { WorkList } from '@/components/dashboard/WorkList';
import { WeekPlan } from '@/components/dashboard/WeekPlan';
import { CategoryTreemap } from '@/components/dashboard/CategoryTreemap';
import { WeekdayActivity } from '@/components/dashboard/WeekdayActivity';
import { QuotaCard } from '@/components/dashboard/QuotaCard';
import { ConversionBars } from '@/components/dashboard/ConversionBars';
import { JobDurations } from '@/components/dashboard/JobDurations';
import { TopAds } from '@/components/dashboard/TopAds';
import { CategoryBars } from '@/components/dashboard/CategoryBars';
import { StatusDonut } from '@/components/dashboard/StatusDonut';
import { StatsSection } from '@/components/dashboard/StatsSection';
import { LiveDataStatus } from '@/components/shared/LiveDataStatus';
import { PageContainer, PageHeader, PageLoader, PageSections } from '@/components/ui';
import { RetainedOldAdBanner } from '@/components/ads/RetainedOldAdBanner';
import styles from './page.module.scss';

export default function DashboardPage() {
  const { data: adsData, isLoading: adsLoading } = useAds();
  const ads = useMemo(() => adsData?.ads ?? [], [adsData]);
  const { data: statsData } = useAdStats();
  const now = useNow();

  const adNames = useMemo<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const ad of ads) {
      if (ad.id != null) map[String(ad.id)] = ad.title;
    }
    return map;
  }, [ads]);

  const plan = useMemo(() => weekPlan(ads, statsData, new Date(now)), [ads, statsData, now]);
  // Figures come from active and reserved ads only; drafts, orphaned, deactivated and expired ads would inflate them.
  // The task list shows only those ads too (a dead copy needs a cleanup in the ads list, not a daily task);
  // the week plan and the status chart keep every ad.
  const counted = useMemo(() => countedAds(ads, statsData), [ads, statsData]);
  const projection = useMemo(() => hasProjection(counted.counted), [counted]);

  if (adsLoading) {
    return <PageLoader />;
  }

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Übersicht"
        title="Dashboard"
        subtitle="Verkaufswert, offene Aufgaben, die nächsten 7 Tage und die Zahlen deiner Anzeigen auf einen Blick."
        actions={<LiveDataStatus />}
      />
      <PageSections>
        <RetainedOldAdBanner />
        <div className={`${styles.cockpit} animStagger`}>
          <div className={`${styles.wide} ${styles.hero}`}>
            <HeroSummary ads={ads} counted={counted} />
          </div>
          <div className={`${styles.narrow} ${styles.kpis}`}>
            <KpiRow ads={counted.counted} plan={plan} />
          </div>
          {projection && (
            <div className={styles.wide}>
              <PriceProjection ads={counted.counted} />
            </div>
          )}
          <div className={`${projection ? styles.narrow : styles.full} ${styles.workList}`}>
            <WorkList ads={counted.counted} />
          </div>
          <div className={`${styles.full} ${styles.weekPlan}`}>
            <WeekPlan plan={plan} />
          </div>
          <div className={styles.half}>
            <CategoryTreemap ads={counted.counted} />
          </div>
          <div className={`${styles.half} ${styles.stack}`}>
            <WeekdayActivity />
            <QuotaCard />
          </div>
          <div className={styles.half}>
            <ConversionBars ads={counted.counted} />
          </div>
          <div className={styles.half}>
            <JobDurations />
          </div>
          <div className={styles.third}>
            <TopAds ads={counted.counted} />
          </div>
          <div className={styles.third}>
            <CategoryBars ads={counted.counted} />
          </div>
          <div className={`${styles.third} ${styles.thirdLast}`}>
            <StatusDonut ads={ads} />
          </div>
          <div className={styles.full}>
            <StatsSection stats={statsData?.ads ?? {}} adNames={adNames} />
          </div>
        </div>
      </PageSections>
    </PageContainer>
  );
}
