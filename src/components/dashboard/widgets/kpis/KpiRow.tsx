'use client';

import { memo, useMemo, type ReactNode } from 'react';
import { Badge, MetricTile, SamplePreview, Sparkline } from '@/components/ui';
import {
  formatInt, isExpiringSoon, JOBS_MAX, lastValues, priceDropStats, statsSums, statsFor, summarizeJobs, useData, useJobs, weekOverWeek,
  type AdListItem, type CurrentStats, type DailyTotal, type JobsView, type PlanDay, type WidgetSize,
} from '../sdk';
import { useSampleOf } from '../sample/ads';
import { SAMPLE, SAMPLE_ACTIVE_JOBS } from './sample';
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

const JOBS_SPARK_DAYS = 7;

/** Four tiles: running jobs, ads expiring soon, active price reductions, views — with a trend line where the data has one. */
export const KpiRow = memo(function KpiRow({ ads: stored, plan: storedPlan, size }: KpiRowProps) {
  const { data: storedStats } = useData<CurrentStats>('ad-stats', 'current');
  const { data: storedDaily } = useData<DailyTotal[]>('ad-stats', 'totals');
  const { data: storedJobsView } = useData<JobsView>('jobs', 'summary');
  const { data: jobData } = useJobs(undefined, true, JOBS_MAX, true);
  // Without any ad the card draws the sample account
  const running = summarizeJobs(jobData?.jobs ?? []).active;
  const { data: sample, panel } = useSampleOf(SAMPLE, { ads: stored, activeJobs: running }, []);
  const ads = sample?.ads ?? stored;
  const plan = sample?.plan ?? storedPlan;
  const statsData = sample?.stats ?? storedStats;
  const daily = sample?.dailyTotals ?? storedDaily;
  const jobsView = sample?.jobs ?? storedJobsView;

  const figures = useMemo(() => {
    const { views, synced } = statsSums(ads, statsData);
    const totals = daily ?? [];
    return {
      activeJobs: sample ? SAMPLE_ACTIVE_JOBS : running,
      jobsSpark: jobsView?.perDay.slice(-JOBS_SPARK_DAYS) ?? [],
      expiring: ads.filter((ad) => isExpiringSoon(ad, statsFor(ad, statsData))).length,
      expirySpark: plan.map((day) => day.items.filter((item) => item.kind === 'expiry').length),
      drops: priceDropStats(ads),
      views,
      synced,
      viewsSpark: lastValues(totals, 'views', 7),
      viewsDelta: weekOverWeek(totals, 'views'),
    };
  }, [ads, plan, statsData, daily, jobsView, running, sample]);

  /** Hint, badge and trend line of a tile: the same at every size; the S cell puts the badge under the label, one column of tiles beside it again. */
  const extras = (hint: string, badge: ReactNode, spark: ReactNode) => ({ hint, badge, spark, badgeBelow: size === 's', compactInColumn: true });

  const jobsSpark = figures.jobsSpark.some((n) => n > 0) ? <Sparkline values={figures.jobsSpark} tone="blue" label="Jobs pro Tag, letzte 7 Tage" area /> : undefined;
  const expirySpark = figures.expirySpark.some((n) => n > 0) ? <Sparkline values={figures.expirySpark} tone="orange" label="Abläufe pro Tag, nächste 7 Tage" area /> : undefined;
  const viewsSpark = figures.viewsSpark.length > 1 ? <Sparkline values={figures.viewsSpark} tone="green" label="Aufrufe pro Tag, letzte Tage" area /> : undefined;
  const averageDrop = figures.drops.averageDropPercent;

  const grid = (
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
  return panel ? <SamplePreview standalone title={panel.title} message={panel.message} state={panel.state} failed={panel.failed}>{grid}</SamplePreview> : grid;
});
