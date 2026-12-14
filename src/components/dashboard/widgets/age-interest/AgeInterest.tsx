'use client';

import { memo, useMemo, useState } from 'react';
import { BarList, ChartLegend, EmptyState, FieldHint, MetricTile, Panel, SegmentButton, Segmented, type BarItem } from '@/components/ui';
import { ageInterestPoints, adEditHref, formatInt, isCold, useAdStats, type AdListItem, type AgeInterestPoint, type WidgetSize } from '../sdk';
import { AgeInterestChart, METRICS, type MetricKey } from './AgeInterestChart';
import styles from '../scatter/ScatterChart.module.scss';

/** Fewer ads than this have no meaningful spread: the card explains itself instead. */
const MIN_ADS = 3;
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
  const { data: statsData } = useAdStats();
  const [now] = useState(() => Date.now());
  const [metric, setMetric] = useState<MetricKey>('replies');
  const points = useMemo(() => ageInterestPoints(ads, statsData, now), [ads, statsData, now]);

  if (points.length < MIN_ADS) {
    return (
      <Panel title="Alter gegen Interesse">
        <EmptyState title="Noch zu wenige Anzeigen mit Aktivierungsdatum" message="Sobald mindestens drei Anzeigen mit Aktivierungsdatum und Nachrichten vorliegen, zeigt die Karte hier, ab wann Anzeigen kalt werden." />
      </Panel>
    );
  }

  const coldAds = points.filter(cold).sort((a, b) => b.daysOnline - a.daysOnline);
  const desc = 'Jeder Punkt ist eine Anzeige. Rot: seit 7 Tagen keine Bewegung.';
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
      <Panel title="Alter gegen Interesse" desc={desc}>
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
      <Panel title="Alter gegen Interesse" desc={desc} aside={metricSwitch} footer={legend}>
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
    <Panel title="Alter gegen Interesse" desc={desc} aside={metricSwitch} footer={legend}>
      <div className={styles.chartBox}>
        <AgeInterestChart points={points} coldFrom={COLD_FROM_DAYS} metric={metric} />
      </div>
    </Panel>
  );
});
