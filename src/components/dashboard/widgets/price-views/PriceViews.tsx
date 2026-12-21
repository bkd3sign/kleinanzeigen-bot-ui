'use client';

import { memo, useMemo } from 'react';
import { BarList, ChartLegend, FieldHint, MetricTile, Panel, type BarItem } from '@/components/ui';
import { adEditHref, formatEuro, formatInt, priceViewsPoints, useData, type AdListItem, type CurrentStats, type WidgetSize } from '../sdk';
import { PriceViewsChart } from './PriceViewsChart';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import styles from '../scatter/ScatterChart.module.scss';

/** Red ads listed beside the chart on the large size. */
const RED_ROWS = 6;
/** One line under the title: what a dot is and what red means. */
const HEAD = { title: 'Preis gegen Aufrufe', desc: 'Jeder Punkt ist eine Anzeige. Rot: teuer, kaum aufgerufen.' };

interface PriceViewsProps {
  ads: AdListItem[];
  size: WidgetSize;
}

/** Price against views per day of every online ad as a scatter chart; red marks expensive ads that hardly anyone sees. */
export const PriceViews = memo(function PriceViews({ ads, size }: PriceViewsProps) {
  const { data: statsData, isLoading, isError } = useData<CurrentStats>('ad-stats', 'current');
  const stored = useMemo(() => priceViewsPoints(ads, statsData), [ads, statsData]);
  const { data: sample, panel: sampleProp } = useSampleOf(SAMPLE, stored.points, [{ isLoading, isError }]);
  const { points, priceLimit } = useMemo(() => (sample ? priceViewsPoints(sample.ads, sample.stats) : stored), [sample, stored]);
  const red = useMemo(() => points.filter((p) => p.overpriced).sort((a, b) => b.price - a.price), [points]);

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
      <Panel {...HEAD} sample={sampleProp}>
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
    <Panel {...HEAD} footer={legend} sample={sampleProp}>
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
