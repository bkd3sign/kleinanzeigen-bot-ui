'use client';

import { memo, useMemo } from 'react';
import type { AdListItem } from '@/types/ad';
import { Badge, MetricTile } from '@/components/ui';
import { isExpiringSoon, statsFor } from '@/lib/ads/status';
import { summarizeJobs } from '@/components/bot/jobSummary';
import { jobsPerDay } from '@/lib/dashboard/job-stats';
import { priceDropStats } from '@/lib/dashboard/price-drop';
import { lastValues, weekOverWeek } from '@/lib/dashboard/trend';
import { formatInt } from '@/lib/format-number';
import type { PlanDay } from '@/lib/dashboard/week-plan';
import { useAdStats } from '@/hooks/useAdStats';
import { JOBS_MAX, useJobs } from '@/hooks/useJobs';
import { Sparkline } from './Sparkline';
import styles from './KpiRow.module.scss';

interface KpiRowProps {
  ads: AdListItem[];
  /** The next 7 days (expiries per day feed the expiring tile's trend line). */
  plan: PlanDay[];
}

/** Change against the week before as a badge: green up, red down. */
function DeltaBadge({ percent }: { percent: number }) {
  const variant = percent > 0 ? 'success' : percent < 0 ? 'danger' : 'muted';
  const text = percent > 0 ? `+${percent} %` : percent < 0 ? `−${Math.abs(percent)} %` : '±0 %';
  return <Badge variant={variant} title="Letzte 7 Tage gegenüber den 7 Tagen davor">{text}</Badge>;
}

/** Four tiles: running jobs, ads expiring soon, active price reductions, views — with a trend line where the data has one. */
export const KpiRow = memo(function KpiRow({ ads, plan }: KpiRowProps) {
  const { data: statsData } = useAdStats();
  const { data: jobData } = useJobs(undefined, true, JOBS_MAX, true);

  const figures = useMemo(() => {
    const jobs = jobData?.jobs ?? [];
    let views = 0;
    let synced = 0;
    for (const ad of ads) {
      const st = statsFor(ad, statsData);
      if (!st) continue;
      synced += 1;
      views += st.views;
    }
    const daily = statsData?.daily ?? [];
    return {
      activeJobs: summarizeJobs(jobs).active,
      jobsSpark: jobsPerDay(jobs, 7),
      expiring: ads.filter((ad) => isExpiringSoon(ad, statsFor(ad, statsData))).length,
      expirySpark: plan.map((day) => day.items.filter((item) => item.kind === 'expiry').length),
      drops: priceDropStats(ads),
      views,
      synced,
      viewsSpark: lastValues(daily, 'views', 7),
      viewsDelta: weekOverWeek(daily, 'views'),
    };
  }, [ads, plan, statsData, jobData]);

  return (
    <div className={styles.kpis}>
      <MetricTile
        label="Jobs"
        value={figures.activeJobs}
        large
        panel
        hint="laufen oder warten"
        href="/logs"
        badge={figures.activeJobs > 0 ? <Badge variant="running">Aktiv</Badge> : undefined}
        spark={figures.jobsSpark.some((n) => n > 0) ? <Sparkline values={figures.jobsSpark} tone="blue" label="Jobs pro Tag, letzte 7 Tage" /> : undefined}
      />
      <MetricTile
        label="Ablaufend"
        value={figures.expiring}
        large
        panel
        hint="bald erneuern"
        href={figures.expiring ? '/ads?status=expiring' : undefined}
        badge={<Badge variant="muted">7 Tage</Badge>}
        spark={figures.expirySpark.some((n) => n > 0) ? <Sparkline values={figures.expirySpark} tone="orange" label="Abläufe pro Tag, nächste 7 Tage" /> : undefined}
      />
      <MetricTile
        label="Preissenkung"
        value={figures.drops.active}
        large
        panel
        hint="mit Auto-Senkung"
        badge={figures.drops.averageDropPercent !== null ? <Badge variant="danger" title="Durchschnittlich unter dem ursprünglichen Preis">−{figures.drops.averageDropPercent} %</Badge> : undefined}
      />
      <MetricTile
        label="Aufrufe"
        value={figures.synced ? formatInt(figures.views) : '–'}
        large
        panel
        hint="gesamt"
        badge={figures.viewsDelta !== null ? <DeltaBadge percent={figures.viewsDelta} /> : undefined}
        spark={figures.viewsSpark.length > 1 ? <Sparkline values={figures.viewsSpark} tone="green" label="Aufrufe pro Tag, letzte Tage" /> : undefined}
      />
    </div>
  );
});
