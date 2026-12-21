'use client';

import { memo, useMemo } from 'react';
import type { BadgeVariant } from '@/components/ui';
import { ChartLegend, Panel } from '@/components/ui';
import { formatPercent1, statusBuckets, statusFilterKey, useData, useSegmentPeek, type AdListItem, type CurrentStats, type AdStatusLabel, type WidgetSize } from '../sdk';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import styles from './StatusDonut.module.scss';

interface StatusDonutProps {
  ads: AdListItem[];
  size: WidgetSize;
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
export const StatusDonut = memo(function StatusDonut({ ads: storedAds, size }: StatusDonutProps) {
  const { data: storedStats } = useData<CurrentStats>('ad-stats', 'current');
  // Without any ad the ring draws the sample account
  const { data: sample, panel } = useSampleOf(SAMPLE, storedAds, []);
  const ads = sample?.ads ?? storedAds;
  const statsData = sample?.stats ?? storedStats;
  const buckets = useMemo(() => statusBuckets(ads, statsData), [ads, statsData]);
  const compact = size === 's';
  // The compact ring shows one state at a time in its middle: while hovered or focused, else the tapped one
  const { ref: donutRef, shownKey, segmentProps } = useSegmentPeek<AdStatusLabel>();

  const total = ads.length;
  const share = (count: number) => formatPercent1((count / total) * 100);
  const shown = compact ? buckets.find((b) => b.label === shownKey) : undefined;
  // Rounded, overlapping segments (each later segment's round start covers the previous end), but only
  // when every segment is long enough; many small ones would read as a broken ring
  const rounded = buckets.length > 1 && buckets.every((b) => (b.count / total) * CIRCUMFERENCE >= MIN_ROUNDED_LENGTH);
  let offset = 0;

  return (
    <Panel title="Status" desc="Verteilung nach Zustand" sample={panel}>
      <div className={`${styles.body} ${size === 'm' ? styles.bodyLeft : ''}`}>
        {/* From M on the ring leads at its large size; the legend beside it stays secondary */}
        <div ref={donutRef} className={`${styles.donut} ${compact ? '' : styles.donutLarge}`} data-ring={compact ? 'small' : 'large'}>
          <svg className={styles.svg} viewBox="0 0 100 100" role={compact ? 'group' : 'img'} aria-label={`${total} Anzeigen nach Status`}>
            <circle className={styles.ring} cx="50" cy="50" r={RADIUS} />
            {buckets.map((b) => {
              const length = (b.count / total) * CIRCUMFERENCE;
              const classes = `${styles.slice} ${rounded ? styles.sliceRounded : ''} ${compact ? styles.sliceInteractive : ''} ${TONE[b.variant]}`;
              const common = {
                className: classes,
                cx: '50',
                cy: '50',
                r: RADIUS,
                strokeDasharray: `${length} ${CIRCUMFERENCE - length}`,
                strokeDashoffset: -offset,
              };
              offset += length;
              if (!compact) return <circle key={b.label} {...common} />;
              return (
                <circle
                  key={b.label}
                  {...common}
                  {...segmentProps(b.label, `${b.label}: ${b.count} (${share(b.count)})`)}
                />
              );
            })}
          </svg>
          <div className={styles.center} data-testid="donut-center" aria-hidden={compact ? true : undefined}>
            <span className={`${styles.total} ${compact ? '' : styles.totalLarge}`}>{shown ? shown.count : total}</span>
            <span className={styles.totalLabel}>{shown ? shown.label : 'Gesamt'}</span>
            {shown && <span className={styles.totalShare}>{share(shown.count)}</span>}
          </div>
        </div>
        <ChartLegend
          className={`${size === 'm' ? styles.legendCompact : ''} ${compact ? 'srOnly' : ''}`.trim()}
          compact={size === 'm'}
          data-legend={size === 'm' ? 'compact' : undefined}
          items={buckets.map((b) => {
            const filter = size === 'm' ? statusFilterKey(b.label) : undefined;
            return {
              key: b.label,
              label: b.label,
              tone: TONE[b.variant],
              value: <>{b.count}{size !== 's' && <span className={styles.legendShare}> · {share(b.count)}</span>}</>,
              href: filter ? `/ads?status=${filter}&exact=1` : undefined,
            };
          })}
        />
      </div>
    </Panel>
  );
});
