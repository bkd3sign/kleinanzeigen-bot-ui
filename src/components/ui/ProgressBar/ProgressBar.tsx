import type { CSSProperties, ReactElement } from 'react';
import styles from './ProgressBar.module.scss';

export type ProgressTone = 'accent' | 'green' | 'blue' | 'purple' | 'red' | 'yellow' | 'orange' | 'muted';
/** md: 8 px list bar (dashboard rankings) · sm: 6 px meter on a tertiary track (quota). */
export type ProgressSize = 'sm' | 'md';

interface ProgressSegment {
  /** Share of the track in percent (0–100, clamped). */
  percent: number;
  tone: ProgressTone;
}

interface ProgressBarBaseProps {
  size?: ProgressSize;
  /** Makes the bar an announced progressbar; without it the bar is decorative (`aria-hidden`). */
  meter?: { label: string; now: number; max: number };
  /** Layout only (margins); never colours or sizes. */
  className?: string;
}

type ProgressBarProps = ProgressBarBaseProps & (
  | { percent: number; tone?: ProgressTone; segments?: undefined }
  /** One toned fill after the other, each with its own share of the track. */
  | { segments: readonly ProgressSegment[]; percent?: undefined; tone?: undefined }
);

const clampPercent = (percent: number) => `${Math.min(Math.max(percent, 0), 100)}%`;

/** Track with a toned fill (or several toned segments): ranking rows on the dashboard and the free-ads quota. */
export function ProgressBar({ percent, tone = 'accent', segments, size = 'md', meter, className }: ProgressBarProps): ReactElement {
  const a11y = meter
    ? { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': meter.max, 'aria-valuenow': meter.now, 'aria-label': meter.label }
    : { 'aria-hidden': true as const };
  const classes = [styles.track, styles[size], segments && styles.segmented, className].filter(Boolean).join(' ');
  return (
    <span className={classes} {...a11y}>
      {segments
        ? segments.map((s, i) => (
            <span key={i} className={`${styles.fill} ${styles[s.tone]}`} style={{ '--fill': clampPercent(s.percent) } as CSSProperties} />
          ))
        : <span className={`${styles.fill} ${styles[tone]}`} style={{ '--fill': clampPercent(percent ?? 0) } as CSSProperties} />}
    </span>
  );
}
