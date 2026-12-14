'use client';

import { memo, useMemo } from 'react';
import { BarList, ChartLegend, EmptyState, FieldHint, MetricTile, Panel, type BarItem } from '@/components/ui';
import { adEditHref, formatEuro, formatInt, priceViewsPoints, useAdStats, type AdListItem, type WidgetSize } from '../sdk';
import { PriceViewsChart } from './PriceViewsChart';
import styles from '../scatter/ScatterChart.module.scss';

/** Fewer ads than this have no meaningful spread: the card explains itself instead. */
const MIN_ADS = 3;
/** Red ads listed beside the chart on the large size. */
const RED_ROWS = 6;
/** One line under the title: what a dot is and what red means. */
const DESC = 'Jeder Punkt ist eine Anzeige. Rot: teuer, kaum aufgerufen.';

interface PriceViewsProps {
  ads: AdListItem[];
  size: WidgetSize;
}

/** Price against views per day of every online ad as a scatter chart; red marks expensive ads that hardly anyone sees. */
export const PriceViews = memo(function PriceViews({ ads, size }: PriceViewsProps) {
  const { data: statsData } = useAdStats();
  const { points, priceLimit } = useMemo(() => priceViewsPoints(ads, statsData), [ads, statsData]);
  const red = useMemo(() => points.filter((p) => p.overpriced).sort((a, b) => b.price - a.price), [points]);

  if (points.length < MIN_ADS) {
    return (
      <Panel title="Preis gegen Aufrufe">
        <EmptyState title="Noch zu wenige Anzeigen mit Aufrufen" message="Sobald mindestens drei Anzeigen mit Preis und Aufrufen vorliegen, zeigt die Karte hier, welche zu teuer wirken." />
      </Panel>
    );
  }

  const small = size === 's';
  const legend = (
    <ChartLegend
      layout="row"
      items={[
        { key: 'red', label: 'Teuer, kaum aufgerufen', tone: styles.toneRed, value: formatInt(red.length) },
        { key: 'rest', label: 'Übrige Anzeigen', tone: styles.toneBlue, value: formatInt(points.length - red.length) },
      ]}
    />
  );

  if (small) {
    return (
      <Panel title="Preis gegen Aufrufe" desc={DESC}>
        <div className={styles.figureRow}>
          <MetricTile
            label="Teuer, kaum aufgerufen"
            value={formatInt(red.length)}
            hint={`von ${formatInt(points.length)} Anzeigen`}
            tone={red.length > 0 ? 'danger' : undefined}
            small
            panel
          />
          <PriceViewsChart points={points} priceLimit={priceLimit} compact />
        </div>
      </Panel>
    );
  }

  const maxPrice = Math.max(...red.map((p) => p.price), 1);
  const items: BarItem[] = red.slice(0, RED_ROWS).map((p) => ({
    key: p.file,
    label: p.title || 'Ohne Titel',
    value: formatEuro(p.price),
    share: p.price / maxPrice,
    tone: 'red',
    href: adEditHref(p.file),
    meta: `${formatInt(Math.round(p.viewsPerDay * 10) / 10)} Aufrufe/Tag`,
  }));
  const chart = <PriceViewsChart points={points} priceLimit={priceLimit} />;

  return (
    <Panel title="Preis gegen Aufrufe" desc={DESC} footer={legend}>
      {size === 'l' ? (
        <div className={styles.wide}>
          {chart}
          <div className={styles.redList}>
            <h4 className={styles.redTitle}>Teuer, kaum aufgerufen</h4>
            {items.length === 0 ? <FieldHint>Keine Anzeige ist zugleich teuer und kaum aufgerufen.</FieldHint> : <BarList items={items} compact />}
          </div>
        </div>
      ) : chart}
    </Panel>
  );
});
