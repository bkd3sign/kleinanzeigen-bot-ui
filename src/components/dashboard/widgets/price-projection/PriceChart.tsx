'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import Link from 'next/link';
import { adEditHref, formatEuro, formatWeekdayDayMonth, useElementSize, type SalesValueProjection } from '../sdk';
import styles from './PriceProjection.module.scss';

// Viewbox units equal CSS pixels (the chart is drawn at its measured box size), so labels keep their size; `height` is the minimum.
const DIMS = { width: 700, height: 260, left: 56 };
/** Narrow cells: a lower chart with a slimmer axis column. */
const COMPACT_DIMS = { width: 700, height: 160, left: 52 };
/** Axis-free area chart that fills its container; the height is only the minimum. */
const BARE_DIMS = { width: 700, height: 120, left: 4 };
const GRID_LINES = 3;
/** Price changes listed in the tooltip of one day; more link to the ads list filtered on that day. */
const TOOLTIP_CHANGES = 5;
/** Tooltip width and its distance to the cursor line, in chart pixels. */
const TOOLTIP_WIDTH = 280;
const TOOLTIP_GAP = 12;
const DAY_MS = 86_400_000;

export const dayLabel = (day: number) => formatWeekdayDayMonth(Date.now() + day * DAY_MS);

interface PriceChartProps {
  projection: SalesValueProjection;
  horizon: number;
  /** Lower chart with fewer ticks, for narrow cells. */
  compact?: boolean;
  /** No axes, grid or ticks: the area, the step line and a labelled floor line, filling the container height. */
  bare?: boolean;
}

/** Stepped area chart of the projected sales value with a floor line and a tooltip per day. */
export function PriceChart({ projection, horizon, compact = false, bare = false }: PriceChartProps) {
  const dims = bare ? BARE_DIMS : compact ? COMPACT_DIMS : DIMS;
  // Day under the pointer (or the tapped day on touch); null hides the tooltip
  const [active, setActive] = useState<number | null>(null);
  const gradientId = useId();
  // The chart fills the free height of its container
  const boxRef = useRef<HTMLDivElement>(null);
  const box = useElementSize(boxRef);

  // A tapped tooltip closes on a tap anywhere outside the chart
  useEffect(() => {
    if (active === null) return;
    const close = (e: globalThis.PointerEvent) => { if (!boxRef.current?.contains(e.target as Node)) setActive(null); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [active]);

  const { points, floor } = projection;
  const WIDTH = box.width || dims.width;
  const HEIGHT = Math.max(box.height, dims.height);
  const MARGIN = bare ? { top: 12, right: 4, bottom: 4, left: dims.left } : { top: 16, right: 12, bottom: 28, left: dims.left };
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
  const tickStep = compact || horizon > 28 ? 14 : 7;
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

  // Leaving the whole box closes the tooltip, so the pointer can move onto it and click an ad
  return (
    <div
      ref={boxRef}
      className={`${styles.chartBox} ${bare ? styles.chartBoxFill : ''}`}
      style={{ '--chart-min-height': `${dims.height}px` } as CSSProperties}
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
      {!bare && (
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" className={styles.stopTop} />
            <stop offset="100%" className={styles.stopBottom} />
          </linearGradient>
        </defs>
      )}
      {!bare && Array.from({ length: GRID_LINES + 1 }, (_, i) => {
        const value = yMax - ((yMax - yMin) / GRID_LINES) * i;
        const yy = y(value);
        return (
          <g key={i}>
            <line className={styles.grid} x1={MARGIN.left} x2={WIDTH - MARGIN.right} y1={yy} y2={yy} />
            <text className={styles.axis} x={MARGIN.left - 8} y={yy + 4} textAnchor="end">{formatEuro(value)}</text>
          </g>
        );
      })}
      <path d={area} className={bare ? styles.areaBare : undefined} fill={bare ? undefined : `url(#${gradientId})`} />
      <line className={styles.floor} x1={MARGIN.left} x2={WIDTH - MARGIN.right} y1={y(floor)} y2={y(floor)} />
      {bare && <text className={styles.floorLabel} x={MARGIN.left} y={y(floor) - 6}>Untergrenze {formatEuro(floor)}</text>}
      <path className={styles.total} d={line} />
      {!bare && ticks.map((day) => (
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
  );
}
