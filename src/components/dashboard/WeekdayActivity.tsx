'use client';

import { memo, useMemo } from 'react';
import { FieldHint, Panel } from '@/components/ui';
import { weekdayActivity } from '@/lib/dashboard/trend';
import { useAdStats } from '@/hooks/useAdStats';
import styles from './WeekdayActivity.module.scss';

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const WEEKDAYS_LONG = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

const fmt = (n: number) => (n < 10 ? n.toFixed(1) : String(Math.round(n))).replace('.', ',');

/** Views per weekday: the average gain on that weekday over the days the sync recorded, shaded by how busy it is. */
export const WeekdayActivity = memo(function WeekdayActivity() {
  const { data: statsData } = useAdStats();
  const { days, basisDays } = useMemo(() => weekdayActivity(statsData?.daily ?? []), [statsData]);
  const known = days.flatMap((d) => (d.average === null ? [] : [d.average]));
  const max = Math.max(...known, 0);
  const min = Math.min(...known, max);
  const busiest = max > 0 ? days.find((d) => d.average === max) : undefined;
  // Five steps of one orange from the quietest to the busiest weekday; text colour per step keeps AAA contrast (tokens)
  const level = (average: number | null) => {
    if (average === null || max <= 0) return 0;
    return max === min ? 3 : 1 + Math.min(4, Math.floor(((average - min) / (max - min)) * 5));
  };

  return (
    <Panel
      title="Aktivität je Wochentag"
      desc="Aufrufe im Schnitt je Wochentag"
      footer={
        basisDays > 0 ? (
          <>
            <span>Basis: letzte {basisDays} {basisDays === 1 ? 'Tag' : 'Tage'}</span>
            {busiest && <span>Meiste Aufrufe: {WEEKDAYS_LONG[busiest.weekday]}</span>}
          </>
        ) : undefined
      }
    >
      {basisDays === 0 ? (
        <FieldHint>Noch kein Verlauf – er entsteht mit jedem Abgleich mit Kleinanzeigen.</FieldHint>
      ) : (
        <ul className={styles.days}>
          {days.map((d) => (
            <li key={d.weekday} className={styles.day} data-level={level(d.average)}>
              <span className={styles.value}>{d.average === null ? '–' : fmt(d.average)}</span>
              <span className={styles.name} title={WEEKDAYS_LONG[d.weekday]}>{WEEKDAYS[d.weekday]}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
});
