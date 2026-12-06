'use client';

import { useId, type KeyboardEvent } from 'react';
import styles from './QuietTimeField.module.scss';

interface QuietTimeFieldProps {
  /** Field caption, e.g. „von“ / „bis“. */
  label: string;
  /** Current value as HH:MM (24 h). */
  value: string;
  /** Called with the new HH:MM whenever a segment changes. */
  onChange: (value: string) => void;
}

const MINUTE_STEP = 15;
const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n));
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Quiet-hours time input styled like the app: two tabular number segments with an accent
 * colon, no native `<input type="time">` (iOS renders it as a plain OS control).
 * Steppers: arrows, PageUp/Down (±1 h), direct typing works through the native number input.
 */
export function QuietTimeField({ label, value, onChange }: QuietTimeFieldProps) {
  const hourId = useId();
  const minuteId = useId();
  const [hh = '0', mm = '0'] = value.split(':');

  // An empty segment means the user is mid-edit: saving it as "00" would flash a wrong
  // time on the server, so the change is dropped until the field has a number again.
  const setHour = (raw: string) => { if (raw !== '') onChange(`${pad(clamp(Number(raw), 23))}:${pad(Number(mm) || 0)}`); };
  const setMinute = (raw: string) => { if (raw !== '') onChange(`${pad(Number(hh) || 0)}:${pad(clamp(Number(raw), 59))}`); };

  const stepHour = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      const dir = e.key === 'PageUp' ? 1 : -1;
      onChange(`${pad(clamp((Number(hh) || 0) + dir, 23))}:${pad(Number(mm) || 0)}`);
    }
  };
  const stepMinute = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      const dir = e.key === 'PageUp' ? 1 : -1;
      onChange(`${pad(Number(hh) || 0)}:${pad(clamp((Number(mm) || 0) + dir * MINUTE_STEP, 59))}`);
    }
  };

  return (
    <div className={styles.field} role="group" aria-label={`${label} Uhrzeit`}>
      <span className={styles.label} id={`${hourId}-label`}>{label}</span>
      <input
        id={hourId}
        className={styles.segment}
        type="number"
        min={0}
        max={23}
        inputMode="numeric"
        value={hh}
        aria-label="Stunde"
        onChange={(e) => setHour(e.target.value)}
        onKeyDown={stepHour}
      />
      <span className={styles.colon} aria-hidden="true">:</span>
      <input
        id={minuteId}
        className={styles.segment}
        type="number"
        min={0}
        max={59}
        step={MINUTE_STEP}
        inputMode="numeric"
        value={mm}
        aria-label="Minute"
        onChange={(e) => setMinute(e.target.value)}
        onKeyDown={stepMinute}
      />
    </div>
  );
}
