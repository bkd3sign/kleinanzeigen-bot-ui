'use client';

import { memo, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import Link from 'next/link';
import type { AdListItem } from '@/types/ad';
import { Panel, Segmented, SegmentButton } from '@/components/ui';
import { salesValueProjection } from '@/lib/dashboard/projection';
import { adEditHref } from '@/lib/ads/links';
import { formatEuro } from '@/lib/format-number';
import { formatWeekdayDayMonth } from '@/lib/format-date';
import { useIsPhone } from '@/hooks/useIsPhone';
import { useElementSize } from '@/hooks/useElementSize';
import styles from './PriceProjection.module.scss';

// Whole weeks (2, 4, 8): prices drop on the weekly repost, so each range ends right after a step
const HORIZONS = [14, 28, 56] as const;
const DEFAULT_HORIZON = 28;

// Viewbox units equal CSS pixels (the chart is drawn at its measured box size), so labels keep their size; `height` is the minimum.
const SIZES = { desktop: { width: 700, height: 260, left: 56 }, phone: { width: 330, height: 220, left: 50 } };
const GRID_LINES = 3;
/** Price changes listed in the tooltip of one day; more link to the ads list filtered on that day. */
const TOOLTIP_CHANGES = 5;
/** Tooltip width and its distance to the cursor line, in chart pixels. */
const TOOLTIP_WIDTH = 280;
const TOOLTIP_GAP = 12;
const DAY_MS = 86_400_000;

const dayLabel = (day: number) => formatWeekdayDayMonth(Date.now() + day * DAY_MS);

interface PriceProjectionProps {
  ads: AdListItem[];
}

/** Whether any ad has an automatic price reduction to project. */
export const hasProjection = (ads: readonly AdListItem[]) => salesValueProjection(ads, 1) !== null;

/** Sales value of the ads with an automatic price reduction over the next days: a stepped area line for the sum (prices fall on
 *  repost dates), a dashed line for the floor (minimum prices). */
export const PriceProjection = memo(function PriceProjection({ ads }: PriceProjectionProps) {
  const [horizon, setHorizon] = useState<number>(DEFAULT_HORIZON);
  // Day under the pointer (or the tapped day on touch); null hides the tooltip
  const [active, setActive] = useState<number | null>(null);
  const size = useIsPhone() ? SIZES.phone : SIZES.desktop;
  const gradientId = useId();
  // The chart fills the card's free height (the card stretches to its grid row)
  const boxRef = useRef<HTMLDivElement>(null);
  const box = useElementSize(boxRef);
  const projection = useMemo(() => salesValueProjection(ads, horizon), [ads, horizon]);

  // A tapped tooltip closes on a tap anywhere outside the chart
  useEffect(() => {
    if (active === null) return;
    const close = (e: globalThis.PointerEvent) => { if (!boxRef.current?.contains(e.target as Node)) setActive(null); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [active]);

  if (!projection) return null;

  const { points, floor, adCount } = projection;
  const WIDTH = box.width || size.width;
  const HEIGHT = Math.max(box.height, size.height);
  const MARGIN = { top: 16, right: 12, bottom: 28, left: size.left };
  const innerW = WIDTH - MARGIN.left - MARGIN.right;
  const innerH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const top = Math.max(...points.map((p) => p.total), floor);
  const bottom = Math.min(...points.map((p) => p.total), floor);
  const span = top - bottom || top || 1;
  const yMax = top + span * 0.08;
  const yMin = Math.max(0, bottom - span * 0.08);
  const x = (day: number) => MARGIN.left + (day / horizon) * innerW;
  const y = (value: number) => MARGIN.top + (1 - (value - yMin) / (yMax - yMin || 1)) * innerH;

  // Stepped: a price holds until the day it drops
  const line = points.map((p, i) => (i === 0
    ? `M${x(p.day).toFixed(1)},${y(p.total).toFixed(1)}`
    : `L${x(p.day).toFixed(1)},${y(points[i - 1].total).toFixed(1)}L${x(p.day).toFixed(1)},${y(p.total).toFixed(1)}`)).join('');
  const area = `${line}L${x(horizon).toFixed(1)},${(MARGIN.top + innerH).toFixed(1)}L${x(0).toFixed(1)},${(MARGIN.top + innerH).toFixed(1)}Z`;
  const tickStep = horizon > 28 ? 14 : 7;
  const ticks = Array.from({ length: horizon / tickStep + 1 }, (_, i) => i * tickStep);
  const first = points[0].total;
  const last = points[points.length - 1].total;

  const dayAt = (e: PointerEvent<SVGSVGElement>) => {
    const left = e.currentTarget.getBoundingClientRect().left;
    return Math.min(horizon, Math.max(0, Math.round(((e.clientX - left - MARGIN.left) / innerW) * horizon)));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setActive((d) => Math.min(horizon, Math.max(0, (d ?? 0) + (e.key === 'ArrowRight' ? 1 : -1))));
    } else if (e.key === 'Escape') setActive(null);
  };
  const shown = active !== null && active <= horizon ? points[active] : null;
  // Side with room for the whole tooltip; on a narrow chart it spans the box, so it never runs past the screen edge
  const tipWidth = Math.min(TOOLTIP_WIDTH, WIDTH);
  const tipX = shown ? x(shown.day) : 0;
  const tipSide = tipX + TOOLTIP_GAP + tipWidth <= WIDTH ? 'right' : tipX - TOOLTIP_GAP - tipWidth >= 0 ? 'left' : 'full';

  return (
    <Panel
      title="Preisprojektion"
      desc={`Summe der Preise von ${adCount} ${adCount === 1 ? 'Anzeige' : 'Anzeigen'} mit Auto-Senkung in den nächsten ${horizon} Tagen`}
      aside={
        <Segmented label="Zeitraum der Projektion" size="sm">
          {HORIZONS.map((n) => (
            <SegmentButton key={n} size="sm" active={horizon === n} onClick={() => setHorizon(n)} title={`Die nächsten ${n} Tage`}>
              {n}T
            </SegmentButton>
          ))}
        </Segmented>
      }
      footer={
        <>
          <span className={styles.legend}>
            <span className={styles.legendItem}><span className={`${styles.swatch} ${styles.swatchTotal}`} aria-hidden="true" />Verkaufswert</span>
            <span className={styles.legendItem}><span className={`${styles.swatch} ${styles.swatchFloor}`} aria-hidden="true" />Untergrenze {formatEuro(floor)}</span>
          </span>
          <span>Heute {formatEuro(first)} → in {horizon} Tagen {formatEuro(last)}</span>
        </>
      }
    >
      {/* Leaving the whole box closes the tooltip, so the pointer can move onto it and click an ad */}
      <div
        ref={boxRef}
        className={styles.chartBox}
        style={{ '--chart-min-height': `${size.height}px` } as CSSProperties}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse') setActive(null); }}
      >
      <svg
        className={styles.chart}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        tabIndex={0}
        aria-label={`Projizierter Verkaufswert: heute ${formatEuro(first)}, in ${horizon} Tagen ${formatEuro(last)}. Pfeiltasten zeigen die einzelnen Tage.`}
        onPointerMove={(e) => { if (e.pointerType === 'mouse') setActive(dayAt(e)); }}
        onPointerDown={(e) => setActive(dayAt(e))}
        onKeyDown={onKey}
        onBlur={(e) => { if (!boxRef.current?.contains(e.relatedTarget as Node | null)) setActive(null); }}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" className={styles.stopTop} />
            <stop offset="100%" className={styles.stopBottom} />
          </linearGradient>
        </defs>
        {Array.from({ length: GRID_LINES + 1 }, (_, i) => {
          const value = yMax - ((yMax - yMin) / GRID_LINES) * i;
          const yy = y(value);
          return (
            <g key={i}>
              <line className={styles.grid} x1={MARGIN.left} x2={WIDTH - MARGIN.right} y1={yy} y2={yy} />
              <text className={styles.axis} x={MARGIN.left - 8} y={yy + 4} textAnchor="end">{formatEuro(value)}</text>
            </g>
          );
        })}
        <path d={area} fill={`url(#${gradientId})`} />
        <line className={styles.floor} x1={MARGIN.left} x2={WIDTH - MARGIN.right} y1={y(floor)} y2={y(floor)} />
        <path className={styles.total} d={line} />
        {ticks.map((day) => (
          <text key={day} className={styles.axis} x={x(day)} y={HEIGHT - 6} textAnchor={day === 0 ? 'start' : day === horizon ? 'end' : 'middle'}>
            {day === 0 ? 'Heute' : `+${day / 7} Wo.`}
          </text>
        ))}
        {shown && (
          <g aria-hidden="true">
            <line className={styles.cursor} x1={x(shown.day)} x2={x(shown.day)} y1={MARGIN.top} y2={MARGIN.top + innerH} />
            <circle className={styles.cursorDot} cx={x(shown.day)} cy={y(shown.total)} r={5} />
          </g>
        )}
      </svg>
      {shown && (
        <div
          className={styles.tooltip}
          role="status"
          style={{ '--tip-x': `${tipX}px`, '--tip-y': `${MARGIN.top}px`, '--tip-w': `${tipWidth}px` } as CSSProperties}
          data-side={tipSide}
          data-day={shown.date}
        >
          <div className={styles.tipHead}>
            <span>{shown.day === 0 ? 'Heute' : dayLabel(shown.day)}</span>
            <strong className={styles.tipTotal}>{formatEuro(shown.total)}</strong>
          </div>
          {shown.changes.length > 0 && (
            <ul className={styles.tipList}>
              {shown.changes.slice(0, TOOLTIP_CHANGES).map((c) => (
                <li key={c.file}>
                  <Link href={adEditHref(c.file)} className={styles.tipLink}>
                    <span className={styles.tipTitle}>{c.title}</span>
                    <span className={styles.tipPrice}>{formatEuro(c.from)} → {formatEuro(c.to)}</span>
                  </Link>
                </li>
              ))}
              {shown.changes.length > TOOLTIP_CHANGES && (
                <li>
                  <Link href={`/ads?status=all&price_drop=${shown.date}`} className={styles.tipMore}>
                    Alle {shown.changes.length} anzeigen
                  </Link>
                </li>
              )}
            </ul>
          )}
        </div>
      )}
      </div>
    </Panel>
  );
});
