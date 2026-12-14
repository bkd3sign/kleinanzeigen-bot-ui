'use client';

import { quotaTone, useSegmentPeek, type QuotaStage, type QuotaTone } from '../sdk';
import styles from './QuotaGauge.module.scss';

export interface GaugePart {
  key: string;
  label: string;
  used: number;
}

const RADIUS = 42;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const HALF = CIRCUMFERENCE / 2;

const TONE_CLASS: Record<QuotaTone, string> = {
  accent: styles.toneAccent,
  blue: styles.toneBlue,
  purple: styles.tonePurple,
  yellow: styles.toneYellow,
  orange: styles.toneOrange,
  red: styles.toneRed,
};

/** Colour class of the part at `index`; the arc segment and its legend dot share it. */
export const gaugeTone = (index: number, stage: QuotaStage): string => TONE_CLASS[quotaTone(index, stage)];

interface QuotaGaugeProps {
  parts: GaugePart[];
  limit: number;
  stage: QuotaStage;
  free: number;
  /** What the whole gauge is about, for the accessible name. */
  label: string;
}

/**
 * Half-ring gauge of a quota: one arc segment per part of the used count, the rest as the muted track, the free count in the
 * middle. Hovering, focusing or tapping a segment shows its part and count in the middle instead.
 */
export function QuotaGauge({ parts, limit, stage, free, label }: QuotaGaugeProps) {
  // The middle shows one part at a time: while hovered or focused, else the tapped one
  const { ref: gaugeRef, shownKey, segmentProps } = useSegmentPeek<string>();
  const shown = parts.find((p) => p.key === shownKey);

  let offset = 0;
  const arcs = parts.flatMap((part, index) => {
    if (part.used <= 0) return [];
    // A sum above the limit stops at the end of the ring
    const length = Math.min((part.used / limit) * HALF, HALF - offset);
    if (length <= 0) return [];
    const arc = (
      <circle
        key={part.key}
        className={`${styles.seg} ${gaugeTone(index, stage)}`}
        cx="50"
        cy="50"
        r={RADIUS}
        transform="rotate(180 50 50)"
        strokeDasharray={`${length} ${CIRCUMFERENCE - length}`}
        strokeDashoffset={-offset}
        data-gauge-part={part.key}
        {...segmentProps(part.key, `${part.label}: ${part.used}`)}
      />
    );
    offset += length;
    return [arc];
  });

  const numberTone = stage === 'full' ? styles.numberHot : stage === 'ok' ? '' : styles.numberWarm;

  return (
    <div ref={gaugeRef} className={styles.gauge} data-testid="quota-gauge">
      <svg className={styles.svg} viewBox="0 0 100 56" role="group" aria-label={label}>
        <circle className={styles.track} cx="50" cy="50" r={RADIUS} transform="rotate(180 50 50)" strokeDasharray={`${HALF} ${CIRCUMFERENCE - HALF}`} />
        {arcs}
      </svg>
      <div className={styles.center} data-testid="gauge-center" aria-hidden="true">
        <span className={`${styles.number} ${shown ? '' : numberTone}`}>{shown ? shown.used : free}</span>
        <span className={styles.numberLabel}>{shown ? shown.label : free === 0 ? 'Limit erreicht' : 'noch kostenlos'}</span>
      </div>
    </div>
  );
}
