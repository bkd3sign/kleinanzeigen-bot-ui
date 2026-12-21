'use client';

import { memo, useMemo, useState } from 'react';
import { BarList, ChartLegend, FieldHint, MetricTile, Panel, SegmentButton, Segmented, type BarItem } from '@/components/ui';
import { ageInterestPoints, adEditHref, formatInt, isCold, useData, type AdListItem, type CurrentStats, type AgeInterestPoint, type WidgetSize } from '../sdk';
import { AgeInterestChart, METRICS, type MetricKey } from './AgeInterestChart';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import styles from '../scatter/ScatterChart.module.scss';

/** Cold ads listed beside the chart on the large size. */
const COLD_ROWS = 6;
/** An ad counts as cold from this age when it stopped drawing interest: no message ever, nothing moved for a week. */
export const COLD_FROM_DAYS = 14;

interface AgeInterestProps {
  ads: AdListItem[];
  size: WidgetSize;
}

const cold = (p: AgeInterestPoint): boolean => isCold(p, COLD_FROM_DAYS);

/** Days online against replies: shows at which age ads stop drawing interest. */
export const AgeInterest = memo(function AgeInterest({ ads, size }: AgeInterestProps) {
  const { data: statsData, isLoading, isError } = useData<CurrentStats>('ad-stats', 'current');
  const [now] = useState(() => Date.now());
  const [metric, setMetric] = useState<MetricKey>('replies');
  const stored = useMemo(() => ageInterestPoints(ads, statsData, now), [ads, statsData, now]);
  const { data: sample, panel: sampleProp } = useSampleOf(SAMPLE, stored, [{ isLoading, isError }]);
  const points = useMemo(() => (sample ? ageInterestPoints(sample.ads, sample.stats, now) : stored), [sample, stored, now]);

  const coldAds = points.filter(cold).sort((a, b) => b.daysOnline - a.daysOnline);
  const head = { title: 'Alter gegen Interesse', desc: 'Jeder Punkt ist eine Anzeige. Rot: seit 7 Tagen keine Bewegung.' };
  const metricSwitch = (
    <Segmented label="Interesse-Metrik wählen" size="sm">
      {METRICS.map((m) => (
        <SegmentButton key={m.key} size="sm" active={m.key === metric} onClick={() => setMetric(m.key)}>
          {m.label}
        </SegmentButton>
      ))}
    </Segmented>
  );
  const legend = (
    <ChartLegend
      layout="row"
      items={[
        { key: 'cold', label: 'Ohne Interesse', tone: styles.toneRed, value: formatInt(coldAds.length) },
        { key: 'warm', label: 'Mit Interesse', tone: styles.toneBlue, value: formatInt(points.length - coldAds.length) },
      ]}
    />
  );

  if (size === 's') {
    return (
      <Panel {...head} sample={sampleProp}>
        <div className={styles.figureRow}>
          <MetricTile
            label="Ohne Interesse"
            value={formatInt(coldAds.length)}
            hint={`ab ${COLD_FROM_DAYS} Tagen, von ${formatInt(points.length)} Anzeigen`}
            tone={coldAds.length > 0 ? 'danger' : undefined}
            small
            panel
          />
          <AgeInterestChart points={points} compact coldFrom={COLD_FROM_DAYS} />
        </div>
      </Panel>
    );
  }

  if (size === 'l') {
    const maxDays = Math.max(...coldAds.map((p) => p.daysOnline), 1);
    const items: BarItem[] = coldAds.slice(0, COLD_ROWS).map((p) => ({
      key: p.file,
      label: p.title || 'Ohne Titel',
      value: `${formatInt(p.daysOnline)} Tage`,
      share: p.daysOnline / maxDays,
      tone: 'red',
      href: adEditHref(p.file),
      meta: 'kein Interesse',
    }));
    return (
      <Panel {...head} aside={metricSwitch} footer={legend} sample={sampleProp}>
        <div className={styles.wide}>
          <AgeInterestChart points={points} coldFrom={COLD_FROM_DAYS} metric={metric} />
          <div className={styles.redList}>
            <h4 className={styles.redTitle}>Ohne Interesse</h4>
            {items.length === 0 ? <FieldHint>Keine Anzeige ist schon kalt — alle ziehen noch Interesse.</FieldHint> : <BarList items={items} compact />}
          </div>
        </div>
      </Panel>
    );
  }

  return (
    <Panel {...head} aside={metricSwitch} footer={legend} sample={sampleProp}>
      <div className={styles.chartBox}>
        <AgeInterestChart points={points} coldFrom={COLD_FROM_DAYS} metric={metric} />
      </div>
    </Panel>
  );
});
