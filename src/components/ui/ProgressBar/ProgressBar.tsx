import type { CSSProperties, ReactElement } from 'react';
import styles from './ProgressBar.module.scss';

export type ProgressTone = 'accent' | 'green' | 'blue' | 'purple' | 'red' | 'yellow' | 'orange';
/** md: 8 px list bar (dashboard rankings) · sm: 6 px meter on a tertiary track (quota). */
export type ProgressSize = 'sm' | 'md';

interface ProgressBarProps {
  /** Fill in percent (0–100, clamped). */
  percent: number;
  tone?: ProgressTone;
  size?: ProgressSize;
  /** Makes the bar an announced progressbar; without it the bar is decorative (`aria-hidden`). */
  meter?: { label: string; now: number; max: number };
  /** Layout only (margins); never colours or sizes. */
  className?: string;
}

/** Track with a toned fill: ranking rows on the dashboard and the free-ads quota. */
export function ProgressBar({ percent, tone = 'accent', size = 'md', meter, className }: ProgressBarProps): ReactElement {
  const a11y = meter
    ? { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': meter.max, 'aria-valuenow': meter.now, 'aria-label': meter.label }
    : { 'aria-hidden': true as const };
  return (
    <span className={[styles.track, styles[size], className].filter(Boolean).join(' ')} {...a11y}>
      <span className={`${styles.fill} ${styles[tone]}`} style={{ '--fill': `${Math.min(Math.max(percent, 0), 100)}%` } as CSSProperties} />
    </span>
  );
}
