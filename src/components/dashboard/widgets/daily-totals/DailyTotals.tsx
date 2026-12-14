'use client';

import { memo, useMemo, useState } from 'react';
import { ChartLegend, EmptyState, Panel } from '@/components/ui';
import { DAILY_WINDOW_DAYS, dailySeries, formatDayMonth, formatInt, hasTrend, seriesDate, useAdStats, type DailySeries, type WidgetSize } from '../sdk';
import { DailyTotalsChart } from './DailyTotalsChart';
import styles from './DailyTotals.module.scss';

const SERIES = [
  { key: 'views', label: 'Aufrufe', total: 'totalViews', tone: 'accent' },
  { key: 'watchlist', label: 'Merkliste', total: 'totalWatchlist', tone: 'purple' },
  { key: 'replies', label: 'Nachrichten', total: 'totalReplies', tone: 'green' },
] as const;

interface DailyTotalsProps {
  size: WidgetSize;
  /** Look `bars` stacks one bar per day instead of three lines. */
  bars?: boolean;
}

/** Views, watchlist and replies per day over the last 30 days, as lines (default) or stacked bars. */
export const DailyTotals = memo(function DailyTotals({ size, bars = false }: DailyTotalsProps) {
  const { data: statsData } = useAdStats();
  const [now] = useState(() => Date.now());
  const series = useMemo(() => dailySeries(statsData, DAILY_WINDOW_DAYS, now), [statsData, now]);
  const trend = hasTrend(series);

  if (!trend) {
    return (
      <Panel title="Aufrufe, Merkliste, Nachrichten">
        <EmptyState title="Noch kein Verlauf" message="Sobald der Abgleich mindestens zwei Tage lang Zahlen gesammelt hat, zeigt die Karte hier den Verlauf." />
      </Panel>
    );
  }

  const legendItems = SERIES.map((s) => ({
    key: s.key,
    label: s.label,
    tone: styles[s.tone],
    value: formatInt(series[s.total] as number),
  }));

  if (size === 's') {
    return (
      <Panel title="Aufrufe, Merkliste, Nachrichten" desc="letzte 30 Tage">
        <div className={styles.sChart}>
          <ChartLegend items={legendItems} layout="column" compact />
          <DailyTotalsChart series={series} bars={bars} compact />
        </div>
      </Panel>
    );
  }

  return (
    <Panel
      title="Aufrufe, Merkliste, Nachrichten"
      desc="alle Anzeigen, pro Tag, letzte 30 Tage"
      footer={<span className={styles.range}>{rangeText(series)}</span>}
    >
      <DailyTotalsChart series={series} bars={bars} />
    </Panel>
  );
});

/** „13.11. – 13.12.“: the covered window, built from local dates (never UTC). */
const rangeText = (series: DailySeries): string => {
  const last = series.views.length - 1;
  return `${formatDayMonth(seriesDate(series, 0))} – ${formatDayMonth(seriesDate(series, last))}`;
};
