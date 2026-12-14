'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import Link from 'next/link';
import { adEditHref, formatEuro, formatInt, useElementSize, type PriceViewsPoint } from '../sdk';
import styles from '../scatter/ScatterChart.module.scss';

// Viewbox units equal CSS pixels (the chart is drawn at its measured box size), so labels keep their size; `height` is the minimum.
// Left margin fits the y tick (a short rate like „12,9“); the euro ticks on the x axis sit inside the plot.
const DIMS = { width: 700, height: 260, left: 34, ticks: 5 };
/** Narrow cells: a lower chart with a slimmer axis column and fewer ticks. */
const COMPACT_DIMS = { width: 700, height: 170, left: 30, ticks: 3 };
const GRID_LINES = 3;
const DOT_RADIUS = 5;
/** Smaller dots in the compact card (size s). */
const COMPACT_DOT_RADIUS = 3.5;
/** A pointer hit counts within this distance of a dot, in chart pixels. */
const HIT_DISTANCE = 24;
const TOOLTIP_WIDTH = 220;
const TOOLTIP_GAP = 12;

/** Rate with at most one decimal: 3,5. */
const rate = (n: number) => formatInt(Math.round(n * 10) / 10);

/** 1, 2, 5 × 10^k inside [lo, hi], thinned to at most `max` ticks. */
function priceTicks(lo: number, hi: number, max: number): number[] {
  const all: number[] = [];
  for (let exp = Math.floor(Math.log10(lo)); 10 ** exp <= hi; exp++) {
    for (const m of [1, 2, 5]) {
      const v = m * 10 ** exp;
      if (v >= lo && v <= hi) all.push(v);
    }
  }
  const step = Math.ceil(all.length / max);
  const ticks = all.filter((_, i) => i % step === 0);
  return ticks.length > 0 ? ticks : [lo, hi];
}

interface PriceViewsChartProps {
  /** The ads to plot; red ones are those marked `overpriced`. */
  points: readonly PriceViewsPoint[];
  /** Lower chart with fewer ticks, for narrow cells. */
  compact?: boolean;
  /** The 75th price percentile: the zone from here to the right holds the red dots. */
  priceLimit?: number | null;
}

/** Scatter chart: price on a log scale against views per day; every dot is reachable by keyboard and links to its ad. */
export function PriceViewsChart({ points, compact = false, priceLimit }: PriceViewsChartProps) {
  const dims = compact ? COMPACT_DIMS : DIMS;
  // Index of the dot under the pointer (or the tapped/selected one); null hides the tooltip
  const [active, setActive] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const box = useElementSize(boxRef);
  const redGradId = useId();

  // A tapped tooltip closes on a tap anywhere outside the chart
  useEffect(() => {
    if (active === null) return;
    const close = (e: globalThis.PointerEvent) => { if (!boxRef.current?.contains(e.target as Node)) setActive(null); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [active]);

  const WIDTH = box.width || dims.width;
  const HEIGHT = Math.max(box.height, dims.height);
  const MARGIN = { top: 26, right: 8, bottom: 28, left: dims.left };
  const innerW = WIDTH - MARGIN.left - MARGIN.right;
  const innerH = HEIGHT - MARGIN.top - MARGIN.bottom;

  const prices = points.map((p) => p.price);
  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  // Equal prices still need a span; a little room on both sides keeps the outer dots off the axes
  const logSpan = Math.max(Math.log(maxPrice) - Math.log(minPrice), Math.log(1.5));
  const logMid = (Math.log(maxPrice) + Math.log(minPrice)) / 2;
  const logLo = logMid - logSpan * 0.54;
  const logHi = logMid + logSpan * 0.54;
  const yMax = Math.max(...points.map((p) => p.viewsPerDay), 0.1) * 1.1;
  const x = (price: number) => MARGIN.left + ((Math.log(price) - logLo) / (logHi - logLo)) * innerW;
  const y = (value: number) => MARGIN.top + (1 - value / yMax) * innerH;
  const ticks = priceTicks(Math.exp(logLo), Math.exp(logHi), dims.ticks);

  // Left to right, so the arrow keys walk the dots in price order
  const ordered = [...points].sort((a, b) => a.price - b.price || b.viewsPerDay - a.viewsPerDay);
  const red = ordered.filter((p) => p.overpriced).length;

  const nearest = (e: PointerEvent<SVGSVGElement>): number | null => {
    const rect = e.currentTarget.getBoundingClientRect();
    let best: number | null = null;
    let bestDistance = HIT_DISTANCE;
    ordered.forEach((p, i) => {
      const d = Math.hypot(x(p.price) - (e.clientX - rect.left), y(p.viewsPerDay) - (e.clientY - rect.top));
      if (d <= bestDistance) { best = i; bestDistance = d; }
    });
    return best;
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const step = e.key === 'ArrowRight' ? 1 : -1;
      setActive((i) => Math.min(ordered.length - 1, Math.max(0, (i ?? (step > 0 ? -1 : ordered.length)) + step)));
    } else if (e.key === 'Escape') setActive(null);
  };

  const shown = active !== null ? ordered[active] : null;
  const tipWidth = Math.min(TOOLTIP_WIDTH, WIDTH);
  const tipX = shown ? x(shown.price) : 0;
  const tipY = shown ? y(shown.viewsPerDay) : 0;
  const tipSide = tipX + TOOLTIP_GAP + tipWidth <= WIDTH ? 'right' : tipX - TOOLTIP_GAP - tipWidth >= 0 ? 'left' : 'full';

  // Leaving the whole box closes the tooltip, so the pointer can move onto it and click the ad
  return (
    <div
      ref={boxRef}
      className={styles.chartBox}
      style={{ '--chart-min-height': `${dims.height}px` } as CSSProperties}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') setActive(null); }}
    >
      <svg
        className={styles.chart}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        tabIndex={0}
        aria-label={`Preis gegen Aufrufe pro Tag: ${points.length} Anzeigen, ${red} davon teuer, aber kaum aufgerufen. Pfeiltasten wählen eine Anzeige.`}
        onPointerMove={(e) => { if (e.pointerType === 'mouse') setActive(nearest(e)); }}
        onPointerDown={(e) => setActive(nearest(e))}
        onKeyDown={onKey}
        onBlur={(e) => { if (!boxRef.current?.contains(e.relatedTarget as Node | null)) setActive(null); }}
      >
        {Array.from({ length: GRID_LINES + 1 }, (_, i) => {
          const value = (yMax / GRID_LINES) * i;
          return (
            <g key={i}>
              <line className={styles.grid} x1={MARGIN.left} x2={WIDTH - MARGIN.right} y1={y(value)} y2={y(value)} />
              <text className={styles.axis} x={MARGIN.left - 8} y={y(value) + 4} textAnchor="end">{rate(value)}</text>
            </g>
          );
        })}
        {ticks.map((price) => (
          <text key={price} className={styles.axis} x={x(price)} y={HEIGHT - 6} textAnchor="middle">{formatEuro(price)}</text>
        ))}
        <text className={styles.axis} x={MARGIN.left} y={MARGIN.top - 8} textAnchor="start">Aufrufe/Tag</text>
        {priceLimit != null && (
          <>
            {/* The expensive zone deepens to the right: the further right, the redder it reads */}
            <defs>
              <linearGradient id={redGradId} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="var(--red)" stopOpacity="0" />
                <stop offset="1" stopColor="var(--red)" stopOpacity="0.14" />
              </linearGradient>
            </defs>
            <rect x={x(priceLimit)} y={MARGIN.top} width={Math.max(0, WIDTH - MARGIN.right - x(priceLimit))} height={y(0) - MARGIN.top} fill={`url(#${redGradId})`} />
          </>
        )}
        {ordered.map((p, i) => (
          <circle
            key={p.file}
            className={`${p.overpriced ? styles.dotRed : styles.dot} ${i === active ? styles.dotActive : ''}`}
            cx={x(p.price)}
            cy={y(p.viewsPerDay)}
            r={i === active ? (compact ? COMPACT_DOT_RADIUS : DOT_RADIUS) + 2 : compact ? COMPACT_DOT_RADIUS : DOT_RADIUS}
            data-overpriced={p.overpriced ? '' : undefined}
          />
        ))}
      </svg>
      {shown && (
        <div
          className={styles.tooltip}
          role="status"
          style={{ '--tip-x': `${tipX}px`, '--tip-y': `${Math.min(Math.max(tipY - 24, 0), HEIGHT - 72)}px`, '--tip-w': `${tipWidth}px` } as CSSProperties}
          data-side={tipSide}
        >
          <Link href={adEditHref(shown.file)} className={styles.tipLink}>
            <span className={styles.tipTitle}>{shown.title || 'Ohne Titel'}</span>
          </Link>
          <div className={styles.tipRow}>
            <span>{formatEuro(shown.price)}</span>
            <span>{rate(shown.viewsPerDay)} Aufrufe/Tag</span>
          </div>
          {shown.overpriced && <div className={styles.tipFlag}>Teuer, kaum aufgerufen</div>}
        </div>
      )}
    </div>
  );
}
