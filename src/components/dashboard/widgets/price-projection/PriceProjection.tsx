'use client';

import { memo, useMemo, useState } from 'react';
import { Badge, ChartLegend, MetricTile, Panel, SampleLink as Link, Segmented, SegmentButton, UiIcon } from '@/components/ui';
import { adEditHref, formatEuro, formatPercent1, salesValueProjection, type AdListItem, type PriceChange, type SalesValueProjection, type WidgetSize } from '../sdk';
import { PriceChart, dayLabel } from './PriceChart';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';
import styles from './PriceProjection.module.scss';

export type ProjectionLook = 'chart' | 'figures';

// Whole weeks (2, 4, 8): prices drop on the weekly repost, so each range ends right after a step
const HORIZONS = [14, 28, 56] as const;
const DEFAULT_HORIZON = 28;
/** Price drops listed beside the chart on the large size. */
const NEXT_DROPS = 5;

interface PriceProjectionProps {
  ads: AdListItem[];
  size: WidgetSize;
  look?: ProjectionLook;
}

const horizonSwitch = (horizon: number, onChange: (n: number) => void) => (
  <Segmented label="Zeitraum der Projektion" size="sm">
    {HORIZONS.map((n) => (
      <SegmentButton key={n} size="sm" active={horizon === n} onClick={() => onChange(n)} title={`Die nächsten ${n} Tage`}>
        {n}T
      </SegmentButton>
    ))}
  </Segmented>
);

const legend = (projection: SalesValueProjection, horizon: number) => (
  <>
    <ChartLegend
      layout="row"
      items={[
        { key: 'total', label: 'Verkaufswert', tone: styles.toneTotal },
        { key: 'floor', label: `Untergrenze ${formatEuro(projection.floor)}`, tone: styles.toneFloor },
      ]}
    />
    <span>Heute {formatEuro(projection.points[0].total)} → in {horizon} Tagen {formatEuro(projection.points[projection.points.length - 1].total)}</span>
  </>
);

/** Difference between today's and the end value, in € and %. */
function DifferenceBadge({ first, last }: { first: number; last: number }) {
  const diff = last - first;
  const percent = first > 0 ? (Math.abs(diff) / first) * 100 : 0;
  if (diff === 0) return <Badge variant="muted">Keine Änderung</Badge>;
  const sign = diff < 0 ? '−' : '+';
  return <Badge variant={diff < 0 ? 'danger' : 'success'}>{sign}{formatEuro(Math.abs(diff))} · {sign}{formatPercent1(percent)}</Badge>;
}

interface UpcomingDrop extends PriceChange {
  day: number;
}

/** Price drops of the projection, soonest first. */
function upcomingDrops(projection: SalesValueProjection): UpcomingDrop[] {
  return projection.points.flatMap((p) => p.changes.map((c) => ({ ...c, day: p.day })));
}

/** Today's and the end value as two tiles with the difference, above an area chart that fills the rest of the card; `stacked` (S) puts the tiles one under the other. */
function ProjectionFigures({ projection, horizon, stacked }: { projection: SalesValueProjection; horizon: number; stacked: boolean }) {
  const first = projection.points[0].total;
  const last = projection.points[projection.points.length - 1].total;
  return (
    <div className={styles.figuresBody}>
      <div className={stacked ? `${styles.tiles} ${styles.tilesStacked}` : styles.tiles} data-arrangement={stacked ? 'stacked' : 'row'}>
        <div className={styles.tile}>
          <MetricTile label="Heute" value={formatEuro(first)} small panel />
        </div>
        <span className={styles.arrowIcon} aria-hidden="true"><UiIcon name={stacked ? 'chevronDown' : 'chevronRight'} size="sm" /></span>
        <div className={styles.tile}>
          <MetricTile label={`in ${horizon} Tagen`} value={formatEuro(last)} small panel accent badge={<DifferenceBadge first={first} last={last} />} />
        </div>
      </div>
      <div className={styles.areaChart}>
        <PriceChart projection={projection} horizon={horizon} bare />
      </div>
    </div>
  );
}

/** The first price drop as one line under the chart. */
function NextDropLine({ drop }: { drop: UpcomingDrop | undefined }) {
  if (!drop) return <span>Keine Preissenkung in diesem Zeitraum.</span>;
  return (
    <Link href={adEditHref(drop.file)} className={styles.nextDrop}>
      <span className={styles.nextDropLabel}>Nächste Senkung</span>
      <span>{dayLabel(drop.day)} · <span className={styles.nextDropTitle}>{drop.title}</span> · {formatEuro(drop.from)} → {formatEuro(drop.to)}</span>
    </Link>
  );
}

/** The next price drops of the projection, soonest first. */
function NextDrops({ drops }: { drops: UpcomingDrop[] }) {
  return (
    <div className={styles.drops}>
      <h4 className={styles.dropsTitle}>Nächste Preissenkungen</h4>
      {drops.length === 0 ? (
        <p className={styles.dropsEmpty}>Keine Preissenkung in diesem Zeitraum.</p>
      ) : (
        <ul className={styles.dropList}>
          {drops.slice(0, NEXT_DROPS).map((d) => (
            <li key={`${d.day}-${d.file}`}>
              <Link href={adEditHref(d.file)} className={styles.dropLink}>
                <span className={styles.dropDay}>{dayLabel(d.day)}</span>
                <span className={styles.dropTitle}>{d.title}</span>
                <span className={styles.dropPrice}>{formatEuro(d.from)} → {formatEuro(d.to)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Sales value of the ads with an automatic price reduction over the next days. The chart look draws a stepped area line for the
 *  sum (prices fall on repost dates) and a dashed line for the floor; the figures look shows the end figures with a sparkline.
 *  The small size is fixed at 28 days, medium and large have the period switch, large adds the next drops. */
export const PriceProjection = memo(function PriceProjection({ ads, size, look = 'chart' }: PriceProjectionProps) {
  const [horizon, setHorizon] = useState<number>(DEFAULT_HORIZON);
  const small = size === 's';
  const days = small ? DEFAULT_HORIZON : horizon;
  const stored = useMemo(() => salesValueProjection(ads, days), [ads, days]);
  const { data: sample, panel } = useSampleOf(SAMPLE, stored, []);
  const projection = useMemo(() => (sample ? salesValueProjection(sample.ads, days) : stored), [sample, stored, days])!;

  const adCount = `${projection.adCount} ${projection.adCount === 1 ? 'Anzeige' : 'Anzeigen'}`;
  // The header is live: it never carries the sample's figures
  const desc = sample
    ? 'Summe der Preise der Anzeigen mit Auto-Senkung'
    : small ? `${adCount} mit Auto-Senkung` : `Summe der Preise von ${adCount} mit Auto-Senkung in den nächsten ${days} Tagen`;
  const aside = small ? undefined : horizonSwitch(horizon, setHorizon);
  const first = projection.points[0].total;
  const last = projection.points[projection.points.length - 1].total;
  const drops = upcomingDrops(projection);

  let visual;
  let footer;
  if (look === 'figures') {
    visual = <ProjectionFigures projection={projection} horizon={days} stacked={size === 's'} />;
    // The large size lists the drops beside the chart instead
    if (size !== 'l') footer = <NextDropLine drop={drops[0]} />;
  } else {
    visual = <PriceChart projection={projection} horizon={days} compact={small} />;
    footer = small
      ? (
        <>
          <span>Heute {formatEuro(first)} → in {days} Tagen {formatEuro(last)}</span>
          <DifferenceBadge first={first} last={last} />
        </>
      )
      : legend(projection, days);
  }

  return (
    <Panel
      title="Preisprojektion"
      desc={desc}
      aside={aside}
      footer={footer}
      sample={panel}
    >
      {size === 'l' ? (
        <div className={styles.wide}>
          {visual}
          <NextDrops drops={drops} />
        </div>
      ) : visual}
    </Panel>
  );
});
