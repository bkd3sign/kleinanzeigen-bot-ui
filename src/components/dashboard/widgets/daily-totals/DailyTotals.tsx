'use client';

import { memo } from 'react';
import { ChartLegend, Panel } from '@/components/ui';
import { addDays, formatDayMonth, formatInt, formatWeekdayShort, localDate, useData, type DailySeries, type WidgetSize } from '../sdk';
import { SeriesChart } from '../series-chart/SeriesChart';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import styles from './DailyTotals.module.scss';

const SERIES = [
  { key: 'views', label: 'Aufrufe', total: 'totalViews', tone: 'accent', color: 'var(--accent)' },
  { key: 'watchlist', label: 'Merkliste', total: 'totalWatchlist', tone: 'purple', color: 'var(--purple)' },
  { key: 'replies', label: 'Nachrichten', total: 'totalReplies', tone: 'green', color: 'var(--green)' },
] as const;

/** The three daily series and their day labels, for the shared chart. */
function chartProps(series: DailySeries) {
  return {
    series: SERIES.map((s) => ({ key: s.key, label: s.label, color: s.color, values: series[s.key] })),
    labels: series.views.map((_, i) => formatDayMonth(localDate(addDays(series.start, i)))),
    // The growth of missed days sits on the first day after the gap: the tooltip says which days it covers
    notes: series.mergedFrom.map((from, i) => (from ? `${formatWeekdayShort(localDate(from))}–${formatWeekdayShort(localDate(addDays(series.start, i)))} zusammengefasst` : undefined)),
    ariaLabel: `Verlauf pro Tag über ${series.views.length} Tage: Aufrufe ${formatInt(series.totalViews)}, Merkliste ${formatInt(series.totalWatchlist)}, Nachrichten ${formatInt(series.totalReplies)}. Pfeiltasten wählen einen Tag.`,
  };
}

const TITLE = 'Aufrufe, Merkliste, Nachrichten';

interface DailyTotalsProps {
  size: WidgetSize;
  /** Look `bars` stacks one bar per day instead of three lines. */
  bars?: boolean;
}

/** Views, watchlist and replies per day over the last 30 days, as lines (default) or stacked bars. */
export const DailyTotals = memo(function DailyTotals({ size, bars = false }: DailyTotalsProps) {
  const { data: stored, isLoading, isError } = useData<DailySeries>('ad-stats', 'daily');
  const { data: sample, panel: sampleProp } = useSampleOf(SAMPLE, stored, [{ isLoading, isError }]);
  const series = sample?.dailySeries ?? stored!;

  const legendItems = SERIES.map((s) => ({
    key: s.key,
    label: s.label,
    tone: styles[s.tone],
    value: formatInt(series[s.total] as number),
  }));

  if (size === 's') {
    return (
      <Panel title={TITLE} desc="letzte 30 Tage" sample={sampleProp}>
        <div className={styles.sChart}>
          <ChartLegend items={legendItems} layout="column" compact />
          <SeriesChart {...chartProps(series)} bars={bars} compact />
        </div>
      </Panel>
    );
  }

  return (
    <Panel
      title={TITLE}
      desc="alle Anzeigen, pro Tag, letzte 30 Tage"
      footer={<span className={styles.range}>{rangeText(series)}</span>}
      sample={sampleProp}
    >
      <SeriesChart {...chartProps(series)} bars={bars} />
    </Panel>
  );
});

/** „13.11. – 13.12.“: the covered window, built from local dates (never UTC). */
const rangeText = (series: DailySeries): string => {
  const last = series.views.length - 1;
  return `${formatDayMonth(localDate(addDays(series.start, 0)))} – ${formatDayMonth(localDate(addDays(series.start, last)))}`;
};
