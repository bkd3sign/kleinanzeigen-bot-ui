'use client';

import { memo, useMemo, useState, type CSSProperties } from 'react';
import { ChartLegend, FieldHint, Panel } from '@/components/ui';
import { formatInt, useAdStats, weekdayActivity, type DailyKey, type WeekdayActivity as WeekdayAverage, type WidgetSize } from '../sdk';
import styles from './WeekdayActivity.module.scss';

export type WeekdayActivityLook = 'cells' | 'columns';

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const WEEKDAYS_LONG = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

interface Series {
  key: DailyKey;
  label: string;
  className: string;
  days: readonly WeekdayAverage[];
}

const SERIES: ReadonlyArray<Omit<Series, 'days'>> = [
  { key: 'views', label: 'Aufrufe', className: styles.seriesViews },
  { key: 'watchlist', label: 'Merkliste', className: styles.seriesWatchlist },
  { key: 'replies', label: 'Anfragen', className: styles.seriesReplies },
];

const BARS_CLASS: Record<WidgetSize, string> = { s: styles.barsS, m: '', l: styles.barsL };

const rounded = (average: number) => formatInt(Math.round(average));

interface Heat {
  /** Shade step 0–5 of a weekday's average: 0 without data, 1 the quietest day, 5 the busiest. */
  level: (average: number | null) => number;
  busiest: WeekdayAverage | undefined;
  quietest: WeekdayAverage | undefined;
}

// Five steps of one orange from the quietest to the busiest weekday; text colour per step keeps AAA contrast (tokens)
function heatOf(days: readonly WeekdayAverage[]): Heat {
  const known = days.flatMap((d) => (d.average === null ? [] : [d.average]));
  const max = Math.max(...known, 0);
  const min = Math.min(...known, max);
  const busiest = max > 0 ? days.find((d) => d.average === max) : undefined;
  const quietest = busiest && min < max ? days.find((d) => d.average === min) : undefined;
  const level = (average: number | null) => {
    if (average === null || max <= 0) return 0;
    return max === min ? 3 : 1 + Math.min(4, Math.floor(((average - min) / (max - min)) * 5));
  };
  return { level, busiest, quietest };
}

/** Seven weekday cells, each with its average above the weekday; the busiest one is outlined. */
function CellList({ days, heat }: { days: readonly WeekdayAverage[]; heat: Heat }) {
  return (
    <ul className={styles.days}>
      {days.map((d) => (
        <li key={d.weekday} className={styles.day} data-level={heat.level(d.average)} data-best={d.weekday === heat.busiest?.weekday ? 'true' : undefined}>
          <span className={styles.average} data-testid="weekday-average">{d.average === null ? '–' : rounded(d.average)}</span>
          <span className={styles.name} title={WEEKDAYS_LONG[d.weekday]}>{WEEKDAYS[d.weekday]}</span>
        </li>
      ))}
    </ul>
  );
}

/** Views per weekday: the average gain on that weekday over the days the sync recorded, shaded by how busy it is. */
export const WeekdayActivity = memo(function WeekdayActivity({ size, look = 'cells' }: { size: WidgetSize; look?: WeekdayActivityLook }) {
  const { data: statsData } = useAdStats();
  const [picked, setPicked] = useState<number | null>(null);
  const { days, basisDays } = useMemo(() => weekdayActivity(statsData?.daily ?? []), [statsData]);
  const series = useMemo<Series[]>(
    () => (size === 'l' ? SERIES.map((s) => ({ ...s, days: weekdayActivity(statsData?.daily ?? [], s.key).days })) : []),
    [size, statsData],
  );
  const heat = heatOf(days);
  const { busiest, quietest } = heat;
  const basis = `Basis: letzte ${basisDays} ${basisDays === 1 ? 'Tag' : 'Tage'}`;
  const dayTitle = (d: WeekdayAverage) => `${WEEKDAYS_LONG[d.weekday]}: ${d.average === null ? 'noch keine Daten' : `Ø ${rounded(d.average)} Aufrufe`}`;
  const tapped = picked === null ? undefined : days[picked];
  const sentence = busiest && busiest.average !== null && (
    <p className={styles.sentence}>
      Am meisten Aufrufe am {WEEKDAYS_LONG[busiest.weekday]} (Ø {rounded(busiest.average)})
      {quietest && quietest.average !== null && `, am wenigsten am ${WEEKDAYS_LONG[quietest.weekday]} (Ø ${rounded(quietest.average)})`}.
    </p>
  );

  // One footer line: the best day (at s the tapped day in its place) on the left, the basis on the right
  let lead;
  if (size === 's') {
    lead = (
      <span data-testid="weekday-caption" aria-live="polite">
        {tapped ? dayTitle(tapped) : busiest && `Bester Tag: ${WEEKDAYS_LONG[busiest.weekday]}`}
      </span>
    );
  } else if (size === 'm' && busiest) {
    lead = <span>Meiste Aufrufe: {WEEKDAYS_LONG[busiest.weekday]}</span>;
  }
  const footer = basisDays > 0 ? <>{lead}<span className={styles.basis}>{basis}</span></> : undefined;

  // One column of bars per weekday; each series is scaled to its own peak. Size s shows only the views and no values.
  const columnSeries: Series[] = size === 'l' ? series : [{ ...SERIES[0], days }];
  const peaks = columnSeries.map((s) => Math.max(...s.days.map((d) => d.average ?? 0), 0));
  const columnBars = (d: WeekdayAverage) => (
    <span className={`${styles.bars} ${BARS_CLASS[size]}`}>
      {columnSeries.map((s, i) => {
        const average = s.days[d.weekday].average;
        return (
          <span
            key={s.key}
            className={`${styles.bar} ${s.className}`}
            data-testid="weekday-bar"
            title={size === 's' ? undefined : `Ø ${s.label} ${average === null ? '–' : rounded(average)}`}
          >
            {size !== 's' && <span className={styles.barValue}>{average === null ? '–' : rounded(average)}</span>}
            <span className={styles.barTrack}>
              <span className={styles.barFill} style={{ '--h': `${peaks[i] > 0 && average !== null ? Math.round((average / peaks[i]) * 100) : 0}%` } as CSSProperties} />
            </span>
          </span>
        );
      })}
    </span>
  );

  let body;
  if (basisDays === 0) {
    body = <FieldHint>Noch kein Verlauf – er entsteht mit jedem Abgleich mit Kleinanzeigen.</FieldHint>;
  } else if (look === 'columns') {
    body = (
      <>
        <ul className={`${styles.columns} ${size === 'l' ? styles.columnsWide : ''}`}>
          {days.map((d) => (
            <li key={d.weekday} className={styles.weekColumn} data-testid="weekday-column">
              {size === 's' ? (
                <button
                  type="button"
                  className={styles.pick}
                  data-testid="weekday-pick"
                  title={dayTitle(d)}
                  aria-pressed={picked === d.weekday}
                  onClick={() => setPicked(picked === d.weekday ? null : d.weekday)}
                >
                  {columnBars(d)}
                  <span className={styles.name}>{WEEKDAYS[d.weekday]}</span>
                </button>
              ) : (
                <>
                  {columnBars(d)}
                  <span className={styles.name} title={WEEKDAYS_LONG[d.weekday]} data-best={size === 'm' && d.weekday === busiest?.weekday ? 'true' : undefined}>{WEEKDAYS[d.weekday]}</span>
                </>
              )}
            </li>
          ))}
        </ul>
        {size === 'l' && (
          <>
            <ChartLegend
              layout="row"
              className={styles.legend}
              items={SERIES.map((s) => ({ key: s.key, label: `Ø ${s.label}`, tone: s.className }))}
            />
            {sentence}
          </>
        )}
      </>
    );
  } else if (size === 's') {
    body = (
      <ul className={styles.days}>
        {days.map((d) => (
          <li key={d.weekday} className={styles.column}>
            <button
              type="button"
              className={`${styles.day} ${styles.dayButton}`}
              data-testid="weekday-cell"
              data-level={heat.level(d.average)}
              title={dayTitle(d)}
              aria-pressed={picked === d.weekday}
              onClick={() => setPicked(picked === d.weekday ? null : d.weekday)}
            >
              <span className={styles.name}>{WEEKDAYS[d.weekday]}</span>
            </button>
          </li>
        ))}
      </ul>
    );
  } else if (size === 'm') {
    body = <CellList days={days} heat={heat} />;
  } else {
    body = (
      <>
        <div className={styles.rows}>
          {series.map((s) => (
            <div key={s.key} className={styles.row} data-testid="weekday-row">
              <span className={styles.rowLabel} data-testid="weekday-row-label">Ø {s.label}</span>
              <CellList days={s.days} heat={heatOf(s.days)} />
            </div>
          ))}
        </div>
        {sentence}
      </>
    );
  }

  return (
    <Panel title="Aktivität je Wochentag" desc="Aufrufe im Schnitt je Wochentag" footer={footer}>
      {body}
    </Panel>
  );
});
