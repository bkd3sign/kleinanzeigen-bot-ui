'use client';

import { useMemo } from 'react';
import { Panel } from '@/components/ui';
import { dayKey, minutesIntoDay, useBuyerActivity, weekdayIndex } from '../sdk';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import styles from './BuyerActivity.module.scss';

const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const DAY_LONG = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

/** The grid: eight three-hour slots covering the whole day, the evening one reaching to 24. */
const SLOT_STARTS = [0, 3, 6, 9, 12, 15, 18, 21] as const;
const slotEnd = (slot: number) => (slot === SLOT_STARTS.length - 1 ? 24 : SLOT_STARTS[slot + 1]);
const slotOfHour = (hour: number) => Math.floor(hour / 3);

interface Binned {
  /** Conversation count per weekday (0–6, Monday first) and eight three-hour slot. */
  counts: number[][];
  /** Shade step 0–5 per cell: 0 without data, 5 the busiest slot (same ramp as the weekday cells). */
  levels: number[][];
  peaks: string[];
}

export function bin(receivedDates: readonly string[]): Binned {
  const counts = Array.from({ length: 7 }, () => Array<number>(SLOT_STARTS.length).fill(0));
  for (const receivedDate of receivedDates) {
    const at = Date.parse(receivedDate);
    if (Number.isNaN(at)) continue;
    const date = new Date(at);
    // Weekday and hour in the app time zone, the same on every device.
    counts[weekdayIndex(dayKey(date))][slotOfHour(Math.floor(minutesIntoDay(date) / 60))] += 1;
  }
  const flat = counts.flat();
  const max = Math.max(...flat, 0);
  const min = Math.min(...flat.filter((count) => count > 0), max);
  const levels = counts.map((day) => day.map((count) => {
    if (count <= 0 || max <= 0) return 0;
    return max === min ? 3 : 1 + Math.min(4, Math.floor(((count - min) / (max - min)) * 5));
  }));
  const peakCells = counts
    .flatMap((day, weekday) => day.map((count, slot) => ({ weekday, slot, count })))
    .filter((cell) => cell.count > 0 && cell.count === max);
  const peakSlots = [...new Set(peakCells.map((cell) => cell.slot))]
    .sort((a, b) => peakCells.filter((cell) => cell.slot === b).length - peakCells.filter((cell) => cell.slot === a).length);
  const peaks = peakSlots.map((slot) => {
    const days = peakCells.filter((cell) => cell.slot === slot).map((cell) => cell.weekday).sort((a, b) => a - b).map((weekday) => DAYS[weekday]);
    return `${days.join(', ')} ${SLOT_STARTS[slot]}–${slotEnd(slot)} Uhr`;
  });
  return { counts, levels, peaks };
}

/** When buyers write: the conversation times whose last message came from the buyer, by weekday and time of day. */
export function BuyerActivity() {
  const { data: stored, isLoading, isError } = useBuyerActivity();

  // An answer that says „unavailable“, or none at all, is a failed read like a failed request
  const failedRead = isError || stored?.state === 'unavailable' || (!stored && !isLoading);
  const { data: sample, panel } = useSampleOf(SAMPLE, stored, [{ isLoading, isError: failedRead }]);
  const data = sample ?? stored!;
  const binned = useMemo(() => bin(data.receivedDates), [data]);

  const head = { title: 'Wann schreiben Käufer?', desc: 'Wann Käufer dir schreiben, über alle Konversationen' } as const;
  // A browser that is busy is no failure: the sample says the read follows
  const sampleProp = panel?.state === 'sample' && !panel.failed && stored?.state === 'waiting'
    ? { ...panel, title: 'Abgleich folgt', message: 'Sobald der Browser frei ist, liest die Karte deine Konversationen.' }
    : panel;

  const few = data.total < 20;
  const parts = [
    binned.peaks.length > 0 ? `Meiste Anfragen: ${binned.peaks.join(', ')}` : null,
    `Basis: ${data.total} Konversation${data.total === 1 ? '' : 'en'} mit zuletzt eingegangener Käufer-Nachricht${data.capped ? ', die neuesten' : ''}`,
    few ? 'bei wenig Daten nur ein grober Hinweis' : null,
  ].filter((part): part is string => part !== null);
  const note = parts.join(' · ');

  return (
    <Panel {...head} footer={<span>{note}</span>} sample={sampleProp}>
      <div className={styles.heat} role="img" aria-label="Konversationen mit letzter Käufer-Nachricht nach Wochentag und Tageszeit">
        <span className={styles.corner} />
        {SLOT_STARTS.map((hour) => <span key={hour} className={styles.slotHead}>{hour}</span>)}
        {DAYS.map((day, weekday) => (
          <div key={day} className={styles.row}>
            <span className={styles.dayHead}>{day}</span>
            {binned.counts[weekday].map((count, slot) => (
              <span
                key={slot}
                className={styles.cell}
                data-level={binned.levels[weekday][slot]}
                title={count > 0 ? `${DAY_LONG[weekday]}, ${SLOT_STARTS[slot]}–${slotEnd(slot)} Uhr: ${count} Konversation${count === 1 ? '' : 'en'}` : undefined}
              >
                {count > 0 ? count : ''}
              </span>
            ))}
          </div>
        ))}
      </div>
    </Panel>
  );
}
