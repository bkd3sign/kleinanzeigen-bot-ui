'use client';

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { formatDayMonth, formatInt, useElementSize, type DailySeries } from '../sdk';
import styles from './DailyTotals.module.scss';

// Viewbox units equal CSS pixels (the chart is drawn at its measured box size), so labels keep their size.
// Nearly edgeless: the series maxima sit inside the plot (top left), so the area runs flush with the text.
const DIMS = { width: 700, height: 260, left: 32, right: 4, top: 16, bottom: 26 };
const COMPACT_DIMS = { width: 700, height: 160, left: 28, right: 4, top: 12, bottom: 22 };
const GRID_LINES = 3;
const DAY_MS = 86_400_000;
/** Tooltip width and its distance to the cursor line, in chart pixels. */
const TOOLTIP_WIDTH = 220;
const TOOLTIP_GAP = 12;

const SERIES = [
  { key: 'views', color: 'var(--accent)', label: 'Aufrufe' },
  { key: 'watchlist', color: 'var(--purple)', label: 'Merkliste' },
  { key: 'replies', color: 'var(--green)', label: 'Nachrichten' },
] as const;

/** Local-date parse of `YYYY-MM-DD` (never UTC: the day would shift west of Greenwich). */
const localDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
};

interface ChartProps {
  series: DailySeries;
  /** Stacked bars per day instead of three areas. */
  bars?: boolean;
  /** Lower chart with fewer grid lines for narrow cells. */
  compact?: boolean;
}

/**
 * Views, watchlist and replies per day, each as an area chart like the price projection: a filled area under a
 * strong line, one own scale per series (views dwarf the other two), grid lines with values, a cursor with a
 * tooltip naming the day's true values. Pointer and keyboard pick the day.
 */
export function DailyTotalsChart({ series, bars = false, compact = false }: ChartProps) {
  const dims = compact ? COMPACT_DIMS : DIMS;
  // Unique per instance: two charts on one page never share a gradient id
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const boxRef = useRef<HTMLDivElement>(null);
  const box = useElementSize(boxRef);
  const [active, setActive] = useState<number | null>(null);

  // A tapped tooltip closes on a tap anywhere outside the chart
  useEffect(() => {
    if (active === null) return;
    const close = () => setActive(null);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [active]);

  const days = series.views.length;
  const maxOf = useMemo(() => ({
    views: Math.max(1, ...series.views),
    watchlist: Math.max(1, ...series.watchlist),
    replies: Math.max(1, ...series.replies),
    stacked: Math.max(1, ...series.views.map((_, i) => series.views[i] + series.watchlist[i] + series.replies[i])),
  }), [series]);

  const WIDTH = box.width || dims.width;
  const HEIGHT = Math.max(box.height, dims.height);
  const MARGIN = { top: dims.top, right: dims.right, bottom: dims.bottom, left: dims.left };
  const innerW = WIDTH - MARGIN.left - MARGIN.right;
  const innerH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const step = innerW / Math.max(1, days - 1);
  const x = (i: number) => MARGIN.left + i * step;
  const scale = bars ? maxOf.stacked : undefined;
  const yOf = (key: 'views' | 'watchlist' | 'replies') => (v: number) => MARGIN.top + (1 - v / (scale ?? maxOf[key])) * innerH;

  const line = (key: 'views' | 'watchlist' | 'replies') =>
    series[key].map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${yOf(key)(v).toFixed(1)}`).join('');
  const area = (key: 'views' | 'watchlist' | 'replies') =>
    `${line(key)}L${x(days - 1).toFixed(1)},${(MARGIN.top + innerH).toFixed(1)}L${x(0).toFixed(1)},${(MARGIN.top + innerH).toFixed(1)}Z`;

  // Up to three x-axis ticks: start, middle and end of the window
  const tickIdx = [0, Math.floor(days / 2), days - 1];
  const tickLabel = (i: number) => formatDayMonth(new Date(localDate(series.start).getTime() + i * DAY_MS).toISOString());

  const dayAt = (e: PointerEvent<SVGSVGElement> | KeyboardEvent<SVGSVGElement>, key?: 'left' | 'right') => {
    const left = e.currentTarget.getBoundingClientRect().left;
    const fromX = Math.min(days - 1, Math.max(0, Math.round((( (e as PointerEvent).clientX ?? 0) - left - MARGIN.left) / step)));
    return fromX;
  };

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setActive((d) => Math.min(days - 1, Math.max(0, (d ?? 0) + (e.key === 'ArrowRight' ? 1 : -1))));
    } else if (e.key === 'Escape') {
      setActive(null);
    }
  };

  const shown = active !== null && active >= 0 && active < days ? active : null;
  // Side with room for the whole tooltip; on a narrow chart it spans the box
  const tipWidth = Math.min(TOOLTIP_WIDTH, WIDTH);
  const tipX = shown !== null ? x(shown) : 0;
  const tipSide = tipX + TOOLTIP_GAP + tipWidth <= WIDTH ? 'right' : tipX - TOOLTIP_GAP - tipWidth >= 0 ? 'left' : 'full';

  const gridLines = compact ? 2 : GRID_LINES;

  return (
    <div
      ref={boxRef}
      className={`${styles.chartBox} ${styles.chartBoxFill}`}
      style={{ '--chart-min-height': `${dims.height}px` } as CSSProperties}
      onPointerLeave={(e) => { if (e.pointerType === 'mouse') setActive(null); }}
    >
      <svg
        className={styles.chart}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        tabIndex={0}
        aria-label={`Verlauf pro Tag über ${days} Tage: Aufrufe ${formatInt(series.totalViews)}, Merkliste ${formatInt(series.totalWatchlist)}, Nachrichten ${formatInt(series.totalReplies)}. Pfeiltasten wählen einen Tag.`}
        onPointerMove={(e) => setActive(dayAt(e))}
        onPointerDown={(e) => setActive(dayAt(e))}
        onKeyDown={onKey}
        onBlur={(e) => { if (!boxRef.current?.contains(e.relatedTarget as Node | null)) setActive(null); }}
      >
        <defs>
          {SERIES.map((s) => (
            <linearGradient key={s.key} id={`${uid}-grad-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className={styles[`stopTop_${s.key}`]} />
              <stop offset="100%" className={styles[`stopBottom_${s.key}`]} />
            </linearGradient>
          ))}
          {/* The bars' body: full colour at the top, a step darker at the base — reads as a lit, plastic body */}
          {SERIES.map((s) => (
            <linearGradient key={s.key} id={`${uid}-bar-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className={styles[`barTop_${s.key}`]} />
              <stop offset="100%" className={styles[`barBottom_${s.key}`]} />
            </linearGradient>
          ))}
        </defs>
        {bars ? (
          series.views.map((_, i) => {
            const [v, w, r] = [series.views[i], series.watchlist[i], series.replies[i]];
            // Wider gaps than the hairline: the bars read as days, not as a histogram block
            const barW = Math.max(1, step > 6 ? step - 3 : step - 1);
            const b = x(i) - barW / 2;
            const y0 = yOf('views')(0);
            const [yv, yw, yr] = [yOf('views')(v), yOf('views')(v + w), yOf('views')(v + w + r)];
            // Rounded cap over the whole stack top via one path; the segments under it stay square
            const radius = Math.min(3, barW / 2, Math.max(y0 - yr, 0.1) / 2);
            const cap = `M${b},${yr + radius}a${radius},${radius} 0 0 1 ${radius},-${radius}h${barW - 2 * radius}a${radius},${radius} 0 0 1 ${radius},${radius}V${y0}h-${barW}Z`;
            const segments: Array<[string, number, number]> = [
              [`${uid}-bar-${SERIES[0].key}`, yv, y0],
              [`${uid}-bar-${SERIES[1].key}`, yw, yv],
              [`${uid}-bar-${SERIES[2].key}`, yr, yw],
            ];
            return (
              <g key={i}>
                {segments.map(([fill, yTop, yBottom], k) => (
                  <rect
                    key={k}
                    x={b}
                    y={yTop}
                    width={barW}
                    height={Math.max(0, yBottom - yTop)}
                    fill={`url(#${fill})`}
                    clipPath={`url(#${uid}-cap-${i})`}
                  />
                ))}
                <clipPath id={`${uid}-cap-${i}`}>
                  <path d={cap} />
                </clipPath>
                {/* Lit top edge of the stack, like the KPI tiles' raised surface */}
                <line x1={b + 1} y1={yr + 0.5} x2={b + barW - 1} y2={yr + 0.5} className={styles.barHighlight} />
              </g>
            );
          })
        ) : (
          SERIES.map((s) => (
            <g key={s.key}>
              <path d={area(s.key)} fill={`url(#${uid}-grad-${s.key})`} />
              <path d={line(s.key)} fill="none" stroke={s.color} strokeWidth={compact ? 1.5 : 2} strokeLinecap="round" strokeLinejoin="round" />
            </g>
          ))
        )}
        {Array.from({ length: gridLines + 1 }, (_, i) => {
          const yy = MARGIN.top + (i / gridLines) * innerH;
          return (
            <line key={i} className={styles.grid} x1={MARGIN.left} x2={WIDTH - MARGIN.right} y1={yy} y2={yy} />
          );
        })}
        {bars && Array.from({ length: gridLines + 1 }, (_, i) => (
          <text key={i} className={styles.axis} x={MARGIN.left - 8} y={MARGIN.top + (i / gridLines) * innerH + 4} textAnchor="end">
            {formatInt(Math.round(scale! * (1 - i / gridLines)))}
          </text>
        ))}
        <text className={styles.axis} x={MARGIN.left - 8} y={MARGIN.top + innerH + 4} textAnchor="end">0</text>
        {tickIdx.map((i) => (
          <text key={i} className={styles.axis} x={x(i)} y={HEIGHT - 6} textAnchor={i === 0 ? 'start' : i === days - 1 ? 'end' : 'middle'}>
            {tickLabel(i)}
          </text>
        ))}
        {shown !== null && (
          <g aria-hidden="true">
            <line className={styles.cursor} x1={x(shown)} x2={x(shown)} y1={MARGIN.top} y2={MARGIN.top + innerH} />
            {!bars && SERIES.map((s) => (
              <circle
                key={s.key}
                className={styles.cursorDot}
                cx={x(shown)}
                cy={yOf(s.key)(series[s.key][shown])}
                r={4}
                stroke={s.color}
              />
            ))}
          </g>
        )}
      </svg>
      {shown !== null && (
        <div
          className={styles.tip}
          role="status"
          style={{ '--tip-x': `${tipSide === 'right' ? tipX + TOOLTIP_GAP : tipSide === 'left' ? tipX - TOOLTIP_GAP - tipWidth : 0}px`, '--tip-y': `${MARGIN.top}px`, '--tip-w': `${tipWidth}px` } as CSSProperties}
          data-side={tipSide}
        >
          <span className={styles.tipDate}>{tickLabel(shown)}</span>
          {SERIES.map((s) => (
            <span key={s.key} className={styles.tipRow}>
              <span className={styles.tipSeries}><span className={styles.tipDot} style={{ background: s.color }} />{s.label}</span>
              <strong>{formatInt(series[s.key][shown])}</strong>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
