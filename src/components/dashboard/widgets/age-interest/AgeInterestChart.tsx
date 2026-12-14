'use client';

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import Link from 'next/link';
import { adEditHref, formatInt, isCold, useElementSize, type AgeInterestPoint } from '../sdk';
import styles from '../scatter/ScatterChart.module.scss';

// Viewbox units equal CSS pixels (the chart is drawn at its measured box size), so labels keep their size.
const DIMS = { width: 600, height: 220, left: 28, right: 10, top: 16, bottom: 38 };
const COMPACT_DIMS = { width: 600, height: 150, left: 24, right: 8, top: 12, bottom: 34 };
/** Dot size shared with the price-views scatter; the active dot grows by 2. The compact card uses smaller dots. */
const DOT_RADIUS = 5;
const COMPACT_DOT_RADIUS = 3.5;
/** Pick radius of the pointer, shared with the price-views scatter. */
const HIT_DISTANCE = 24;

interface ChartProps {
  points: AgeInterestPoint[];
  /** Lower chart with fewer labels for narrow cells. */
  compact?: boolean;
  /** Draws the vertical cold line and colours the dots: red = older than this without a reply, blue otherwise. */
  coldFrom?: number;
  /** The interest metric to plot on the y axis; the switch above the card sets it. */
  metric?: MetricKey;
}

/** The y metric to plot against age: each one answers a different question about interest. */
export const METRICS = [
  { key: 'replies', label: 'Nachrichten', value: (p: AgeInterestPoint) => p.replies },
  { key: 'views', label: 'Aufrufe', value: (p: AgeInterestPoint) => p.views },
  { key: 'watchlist', label: 'Merkliste', value: (p: AgeInterestPoint) => p.watchlist },
] as const;
export type MetricKey = (typeof METRICS)[number]['key'];

/** Days online against one interest metric as a scatter chart: pointer and keyboard pick a point, its tooltip links to the ad. */
export function AgeInterestChart({ points, compact = false, coldFrom, metric = 'replies' }: ChartProps) {
  const dims = compact ? COMPACT_DIMS : DIMS;
  const boxRef = useRef<HTMLDivElement>(null);
  const box = useElementSize(boxRef);
  const [active, setActive] = useState<number | null>(null);
  const coldGradId = useId();
  const current = METRICS.find((m) => m.key === metric) ?? METRICS[0];

  // A tapped tooltip closes on a tap anywhere outside the chart
  useEffect(() => {
    if (active === null) return;
    const close = () => setActive(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [active]);

  const { maxDays, maxValue } = useMemo(() => {
    const days = Math.max(...points.map((p) => p.daysOnline));
    const values = points.map(current.value);
    // A little headroom keeps the outer dots off the axes and the top tick readable
    return { maxDays: Math.ceil(days * 1.08), maxValue: Math.max(1, Math.ceil(Math.max(...values) * 1.08)) };
  }, [points, current]);

  const WIDTH = box.width || dims.width;
  const HEIGHT = Math.max(box.height, dims.height);
  const MARGIN = { top: dims.top, right: dims.right, bottom: dims.bottom, left: dims.left };
  const innerW = WIDTH - MARGIN.left - MARGIN.right;
  const innerH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const x = (d: number) => MARGIN.left + (d / Math.max(1, maxDays)) * innerW;
  const y = (v: number) => MARGIN.top + (1 - v / Math.max(1, maxValue)) * innerH;
  // 1, 2, 5 × 10^k up to the oldest ad: readable day ticks instead of a bare 0 and maximum
  const dayTicks = useMemo(() => {
    const step = [1, 2, 5, 10, 20, 50].find((s) => maxDays / s <= 5) ?? 100;
    return Array.from({ length: Math.floor(maxDays / step) }, (_, i) => (i + 1) * step);
  }, [maxDays]);
  const shown = active !== null ? points[active] : null;

  // Same pick radius as the price-views scatter: hover only near a dot, not everywhere on the chart
  const nearest = (e: PointerEvent<SVGSVGElement>): number | null => {
    const rect = e.currentTarget.getBoundingClientRect();
    let best: number | null = null;
    let bestDist = HIT_DISTANCE * HIT_DISTANCE;
    points.forEach((p, i) => {
      const dx = x(p.daysOnline) - (e.clientX - rect.left);
      const dy = y(current.value(p)) - (e.clientY - rect.top);
      if (dx * dx + dy * dy < bestDist) { best = i; bestDist = dx * dx + dy * dy; }
    });
    return best;
  };

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setActive((prev) => Math.min(points.length - 1, Math.max(0, (prev ?? 0) + (e.key === 'ArrowRight' ? 1 : -1))));
    } else if (e.key === 'Escape') {
      setActive(null);
    }
  };

  // Side with room for the whole tooltip; on a narrow chart it spans the box
  const tipWidth = 200;
  const tipX = shown ? x(shown.daysOnline) : 0;
  const tipSide = tipX + tipWidth + 12 <= WIDTH ? 'right' : tipX - tipWidth - 12 >= 0 ? 'left' : 'full';
  return (
    <div
      ref={boxRef}
      className={styles.chartBox}
      style={{ '--chart-min-height': `${dims.height}px` } as CSSProperties}
    >
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className={styles.chart}
        role="img"
        tabIndex={0}
        aria-label={`Alter gegen ${current.label}: ${points.length} Anzeigen, bis ${maxDays} Tage online, bis ${formatInt(maxValue)} ${current.label}. Pfeiltasten wählen eine Anzeige.`}
        onPointerMove={(e) => { if (e.pointerType === 'mouse') setActive(nearest(e)); }}
        onPointerDown={(e) => setActive(nearest(e))}
        onKeyDown={onKey}
      >
        <line x1={MARGIN.left} x2={WIDTH - MARGIN.right} y1={y(0)} y2={y(0)} className={styles.grid} />
        <line x1={MARGIN.left} x2={MARGIN.left} y1={MARGIN.top} y2={y(0)} className={styles.grid} />
        <text x={MARGIN.left - 6} y={y(maxValue) + 4} textAnchor="end" className={styles.axis}>{formatInt(maxValue)}</text>
        <text x={MARGIN.left - 6} y={y(0) + 4} textAnchor="end" className={styles.axis}>0</text>
        <text x={MARGIN.left} y={MARGIN.top - 4} className={styles.axis}>{current.label}</text>
        <text x={MARGIN.left} y={HEIGHT - 20} textAnchor="start" className={styles.axis}>0</text>
        {dayTicks.map((day) => (
          <g key={day}>
            <line x1={x(day)} x2={x(day)} y1={y(0)} y2={y(0) + 4} className={styles.grid} />
            <text x={x(day)} y={HEIGHT - 20} textAnchor="middle" className={styles.axis}>{formatInt(day)}</text>
          </g>
        ))}
        <text x={WIDTH - MARGIN.right} y={HEIGHT - 6} textAnchor="end" className={styles.axis}>Tage online</text>
        {coldFrom !== undefined && coldFrom <= maxDays && (
          <>
            {/* The cold zone deepens to the right: the further right, the colder the ad reads */}
            <defs>
              <linearGradient id={coldGradId} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="var(--red)" stopOpacity="0" />
                <stop offset="1" stopColor="var(--red)" stopOpacity="0.14" />
              </linearGradient>
            </defs>
            <rect x={x(coldFrom)} y={MARGIN.top} width={Math.max(0, x(maxDays) - x(coldFrom))} height={y(0) - MARGIN.top} fill={`url(#${coldGradId})`} />
            <line x1={x(coldFrom)} x2={x(coldFrom)} y1={MARGIN.top} y2={y(0)} className={styles.coldLine} />
            <text x={x(coldFrom) + 4} y={MARGIN.top + 10} className={styles.axis}>kalt ab {coldFrom}</text>
          </>
        )}
        {points.map((p, i) => (
          <Link key={p.file} href={adEditHref(p.file)} aria-label={`${p.title || 'Ohne Titel'}: ${p.daysOnline} Tage online, ${p.replies} Nachrichten`}>
            <circle
              cx={x(p.daysOnline)}
              cy={y(current.value(p))}
              r={i === active ? (compact ? COMPACT_DOT_RADIUS : DOT_RADIUS) + 2 : compact ? COMPACT_DOT_RADIUS : DOT_RADIUS}
              className={`${coldFrom !== undefined && isCold(p, coldFrom) ? styles.dotRed : styles.dot} ${i === active ? styles.dotActive : ''}`}
            />
          </Link>
        ))}
      </svg>
      {shown && (
        <div
          className={styles.tooltip}
          style={{ '--tip-x': `${tipSide === 'right' ? tipX + 12 : tipSide === 'left' ? tipX - tipWidth - 12 : 0}px`, '--tip-y': `${Math.max(8, y(current.value(shown)) - 70)}px`, '--tip-w': `${tipWidth}px` } as CSSProperties}
          data-side={tipSide}
        >
          <Link href={adEditHref(shown.file)} className={styles.tipLink}>
            <span className={styles.tipTitle}>{shown.title || 'Ohne Titel'}</span>
          </Link>
          <div className={styles.tipRow}>
            <span>Tage online</span>
            <span>{formatInt(shown.daysOnline)}</span>
          </div>
          <div className={styles.tipRow}>
            <span>Aufrufe</span>
            <span>{formatInt(shown.views)}</span>
          </div>
          <div className={styles.tipRow}>
            <span>Merkliste</span>
            <span>{formatInt(shown.watchlist)}</span>
          </div>
          <div className={styles.tipRow}>
            <span>Nachrichten</span>
            <span>{formatInt(shown.replies)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
