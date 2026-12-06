'use client';

import { memo, useMemo } from 'react';
import type { AdListItem } from '@/types/ad';
import type { BadgeVariant } from '@/components/ui';
import { FieldHint, Panel } from '@/components/ui';
import { statusBuckets } from '@/lib/dashboard/status-buckets';
import { useAdStats } from '@/hooks/useAdStats';
import styles from './StatusDonut.module.scss';

interface StatusDonutProps {
  ads: AdListItem[];
}

const RADIUS = 42;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** Shortest segment that still reads as a rounded bar (about 8 % of the ring); with shorter ones the ring stays flat. */
const MIN_ROUNDED_LENGTH = 20;

// The slice colour is the status badge's own colour.
const TONE: Record<BadgeVariant, string> = {
  success: styles.success,
  warning: styles.warning,
  danger: styles.danger,
  info: styles.info,
  reserved: styles.reserved,
  muted: styles.muted,
  default: styles.muted,
  primary: styles.info,
  running: styles.info,
};

/** Ads by status (each ad counted once, in the order of the status badge) as a donut with a legend. */
export const StatusDonut = memo(function StatusDonut({ ads }: StatusDonutProps) {
  const { data: statsData } = useAdStats();
  const buckets = useMemo(() => statusBuckets(ads, statsData), [ads, statsData]);
  if (buckets.length === 0) {
    return (
      <Panel title="Status" desc="Verteilung nach Zustand">
        <FieldHint>Noch keine Anzeigen.</FieldHint>
      </Panel>
    );
  }

  const total = ads.length;
  // Rounded, overlapping segments (each later segment's round start covers the previous end), but only
  // when every segment is long enough; many small ones would read as a broken ring
  const rounded = buckets.length > 1 && buckets.every((b) => (b.count / total) * CIRCUMFERENCE >= MIN_ROUNDED_LENGTH);
  let offset = 0;

  return (
    <Panel title="Status" desc="Verteilung nach Zustand">
      <div className={styles.body}>
        <div className={styles.donut}>
          <svg className={styles.svg} viewBox="0 0 100 100" role="img" aria-label={`${total} Anzeigen nach Status`}>
            <circle className={styles.ring} cx="50" cy="50" r={RADIUS} />
            {buckets.map((b) => {
              const length = (b.count / total) * CIRCUMFERENCE;
              const slice = (
                <circle
                  key={b.label}
                  className={`${styles.slice} ${rounded ? styles.sliceRounded : ''} ${TONE[b.variant]}`}
                  cx="50"
                  cy="50"
                  r={RADIUS}
                  strokeDasharray={`${length} ${CIRCUMFERENCE - length}`}
                  strokeDashoffset={-offset}
                />
              );
              offset += length;
              return slice;
            })}
          </svg>
          <div className={styles.center}>
            <span className={styles.total}>{total}</span>
            <span className={styles.totalLabel}>Gesamt</span>
          </div>
        </div>
        <ul className={styles.legend}>
          {buckets.map((b) => (
            <li key={b.label} className={styles.legendRow}>
              <span className={`${styles.dot} ${TONE[b.variant]}`} aria-hidden="true" />
              <span className={styles.legendLabel}>{b.label}</span>
              <span className={styles.legendCount}>{b.count}</span>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
});
