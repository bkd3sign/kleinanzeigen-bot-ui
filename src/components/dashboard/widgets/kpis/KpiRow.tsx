'use client';

import { memo, useMemo, type ReactNode } from 'react';
import { Badge, MetricTile, Sparkline } from '@/components/ui';
import {
  formatInt, isExpiringSoon, jobsPerDay, JOBS_MAX, lastValues, priceDropStats, statsFor, summarizeJobs, useAdStats, useJobs, weekOverWeek,
  type AdListItem, type PlanDay, type WidgetSize,
} from '../sdk';
import styles from './KpiRow.module.scss';

interface KpiRowProps {
  ads: AdListItem[];
  /** The next 7 days (expiries per day feed the expiring tile's trend line). */
  plan: PlanDay[];
  size: WidgetSize;
}

/** Week-over-week change as a signed percentage text. */
function deltaText(percent: number): string {
  return percent > 0 ? `+${percent} %` : percent < 0 ? `−${Math.abs(percent)} %` : '±0 %';
}

/** Change against the week before as a badge: green up, red down. */
function DeltaBadge({ percent }: { percent: number }) {
  const variant = percent > 0 ? 'success' : percent < 0 ? 'danger' : 'muted';
  return <Badge variant={variant} title="Letzte 7 Tage gegenüber den 7 Tagen davor">{deltaText(percent)}</Badge>;
}

/** Four tiles: running jobs, ads expiring soon, active price reductions, views — with a trend line where the data has one. */
export const KpiRow = memo(function KpiRow({ ads, plan, size }: KpiRowProps) {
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

  /** Hint, badge and trend line of a tile: the same at every size; the S cell puts the badge under the label, one column of tiles beside it again. */
  const extras = (hint: string, badge: ReactNode, spark: ReactNode) => ({ hint, badge, spark, badgeBelow: size === 's', compactInColumn: true });

  const jobsSpark = figures.jobsSpark.some((n) => n > 0) ? <Sparkline values={figures.jobsSpark} tone="blue" label="Jobs pro Tag, letzte 7 Tage" area /> : undefined;
  const expirySpark = figures.expirySpark.some((n) => n > 0) ? <Sparkline values={figures.expirySpark} tone="orange" label="Abläufe pro Tag, nächste 7 Tage" area /> : undefined;
  const viewsSpark = figures.viewsSpark.length > 1 ? <Sparkline values={figures.viewsSpark} tone="green" label="Aufrufe pro Tag, letzte Tage" area /> : undefined;
  const averageDrop = figures.drops.averageDropPercent;

  return (
    <div className={size === 'l' ? `${styles.kpis} ${styles.sizeL}` : styles.kpis} data-size={size}>
      <MetricTile
        label="Jobs"
        value={figures.activeJobs}
        large
        panel
        href="/logs"
        {...extras('laufen oder warten', figures.activeJobs > 0 ? <Badge variant="running">Aktiv</Badge> : undefined, jobsSpark)}
      />
      <MetricTile
        label="Ablaufend"
        value={figures.expiring}
        large
        panel
        href={figures.expiring ? '/ads?status=expiring' : undefined}
        {...extras('bald erneuern', <Badge variant="muted">7 Tage</Badge>, expirySpark)}
      />
      <MetricTile
        label="Preissenkung"
        value={figures.drops.active}
        large
        panel
        {...extras(
          'mit Auto-Senkung',
          averageDrop !== null ? <Badge variant="danger" title="Durchschnittlich unter dem ursprünglichen Preis">−{averageDrop} %</Badge> : undefined,
          undefined,
        )}
      />
      <MetricTile
        label="Aufrufe"
        value={figures.synced ? formatInt(figures.views) : '–'}
        large
        panel
        {...extras(
          'gesamt',
          figures.viewsDelta !== null ? <DeltaBadge percent={figures.viewsDelta} /> : undefined,
          viewsSpark,
        )}
      />
    </div>
  );
});
