'use client';

import { useCallback, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { ChartTooltip } from '@/components/ui';
import { formatInt, useChartTip, useElementSize } from '../sdk';
import styles from './SeriesChart.module.scss';

// Viewbox units equal CSS pixels (the chart is drawn at its measured box size), so labels keep their size.
// Nearly edgeless: the series maxima sit inside the plot (top left), so the area runs flush with the text.
const DIMS = { width: 700, height: 260, left: 32, right: 4, top: 16, bottom: 26 };
const COMPACT_DIMS = { width: 700, height: 160, left: 28, right: 4, top: 12, bottom: 22 };
const GRID_LINES = 3;
/** Tooltip width in chart pixels. */
const TOOLTIP_WIDTH = 220;

export interface ChartSeries {
  key: string;
  label: string;
  /** CSS colour of the line, area and bar. */
  color: string;
  /** One value per point; null where the figure has no value yet (nothing is drawn there). */
  values: readonly (number | null)[];
}

interface SeriesChartProps {
  series: readonly ChartSeries[];
  /** One text per point: the x-axis ticks and the tooltip title. */
  labels: readonly string[];
  /** Accessible summary of the whole chart. */
  ariaLabel: string;
  /** Stacked bars per point instead of one area per series. */
  bars?: boolean;
  /** With `bars`: each bar fills its own slot of the plot width (first and last bar stay inside the plot) instead of standing centred on the point of a line chart. */
  band?: boolean;
  /** Lower chart with fewer grid lines for narrow cells. */
  compact?: boolean;
  /** `zero`: each area rises from 0; `range`: each area spans its own lowest to highest value (running totals). */
  baseline?: 'zero' | 'range';
  /** Tooltip text of a value; whole numbers by default. */
  formatValue?: (value: number) => string;
  /**
   * Per point: true where a value was stored on that day. A line segment that touches an unstored day is drawn dashed
   * (the value is carried over, not seen). Omit when every point is a stored one.
   */
  recorded?: readonly boolean[];
  /** Per point: an extra line in the tooltip, e.g. what a merged day stands for. */
  notes?: readonly (string | undefined)[];
}

/**
 * Area or stacked-bar chart of a few series over the same points: a filled area under a strong line, one own scale
 * per series, grid lines, three x-axis ticks, a cursor with a tooltip naming the point's true values. Pointer and
 * keyboard pick the point.
 */
export function SeriesChart({ series, labels, ariaLabel, bars = false, band: bandRequested = false, compact = false, baseline = 'zero', formatValue = formatInt, recorded, notes }: SeriesChartProps) {
  const dims = compact ? COMPACT_DIMS : DIMS;
  // Unique per instance: two charts on one page never share a gradient id
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const boxRef = useRef<HTMLDivElement>(null);
  const box = useElementSize(boxRef);
  const [active, setActive] = useState<number | null>(null);

  const closeTip = useCallback(() => setActive(null), []);

  const points = labels.length;
  const ranges = useMemo(() => series.map((s) => {
    const seen = s.values.filter((v): v is number => v !== null);
    const max = Math.max(1, ...seen);
    const min = baseline === 'range' && seen.length ? Math.min(...seen) : 0;
    return { min, span: Math.max(baseline === 'range' ? 1 : max, max - min) };
  }), [series, baseline]);
  const stackedMax = useMemo(
    () => Math.max(1, ...labels.map((_, i) => series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0))),
    [series, labels],
  );

  const WIDTH = box.width || dims.width;
  const HEIGHT = Math.max(box.height, dims.height);
  const MARGIN = { top: dims.top, right: dims.right, bottom: dims.bottom, left: dims.left };
  const innerW = WIDTH - MARGIN.left - MARGIN.right;
  const innerH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const band = bars && bandRequested;
  const step = band ? innerW / Math.max(1, points) : innerW / Math.max(1, points - 1);
  const x = (i: number) => MARGIN.left + (band ? i + 0.5 : i) * step;
  const yOf = (k: number) => (v: number) => (bars
    ? MARGIN.top + (1 - v / stackedMax) * innerH
    : MARGIN.top + (1 - (v - ranges[k].min) / ranges[k].span) * innerH);

  const bottom = MARGIN.top + innerH;
  const dashedAt = (i: number) => recorded !== undefined && (!recorded[i] || !recorded[i - 1]);
  const point = (k: number, i: number) => `${x(i).toFixed(1)},${yOf(k)(series[k].values[i] as number).toFixed(1)}`;

  // Runs of consecutive points that have a value: each gets its own line and area
  const runsOf = (k: number) => {
    const runs: [number, number][] = [];
    series[k].values.forEach((v, i) => {
      if (v === null) return;
      const last = runs[runs.length - 1];
      if (last && last[1] === i - 1) last[1] = i;
      else runs.push([i, i]);
    });
    return runs;
  };
  // The line, split into solid and dashed subpaths; a single-point run is drawn as a dot
  const lineOf = (k: number) => {
    const out = { solid: '', dashed: '', dots: [] as number[] };
    let continuing: 'solid' | 'dashed' | null = null;
    for (const [a, b] of runsOf(k)) {
      if (a === b) out.dots.push(a);
      continuing = null;
      for (let i = a + 1; i <= b; i += 1) {
        const style = dashedAt(i) ? 'dashed' : 'solid';
        out[style] += `${continuing === style ? 'L' : `M${point(k, i - 1)}L`}${point(k, i)}`;
        continuing = style;
      }
    }
    return out;
  };
  const area = (k: number, a: number, b: number) => {
    let d = '';
    for (let i = a; i <= b; i += 1) d += `${i === a ? 'M' : 'L'}${point(k, i)}`;
    return `${d}L${x(b).toFixed(1)},${bottom.toFixed(1)}L${x(a).toFixed(1)},${bottom.toFixed(1)}Z`;
  };

  // Up to three x-axis ticks: start, middle and end
  const tickIdx = [0, Math.floor(points / 2), points - 1];

  const pointAt = (e: PointerEvent<SVGSVGElement>) => {
    const left = e.currentTarget.getBoundingClientRect().left;
    const at = (e.clientX - left - MARGIN.left) / step;
    return Math.min(points - 1, Math.max(0, band ? Math.floor(at) : Math.round(at)));
  };

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setActive((d) => Math.min(points - 1, Math.max(0, (d ?? 0) + (e.key === 'ArrowRight' ? 1 : -1))));
    } else if (e.key === 'Escape') {
      setActive(null);
    }
  };

  const shown = active !== null && active >= 0 && active < points ? active : null;
  // Title, one row per series and an optional note; a tap on the chart closes the tooltip again
  const tip = useChartTip({
    boxRef, open: active !== null, close: closeTip, dismiss: 'any',
    pointX: shown !== null ? x(shown) : 0, width: TOOLTIP_WIDTH, boxWidth: WIDTH,
    top: MARGIN.top, height: 34 + 22 * series.length + (shown !== null && notes?.[shown] ? 18 : 0), boxHeight: HEIGHT,
  });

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
        aria-label={ariaLabel}
        onPointerMove={(e) => setActive(pointAt(e))}
        onPointerDown={(e) => setActive(pointAt(e))}
        onKeyDown={onKey}
        onBlur={(e) => { if (!boxRef.current?.contains(e.relatedTarget as Node | null)) setActive(null); }}
      >
        <defs>
          {series.map((s) => (
            <linearGradient key={s.key} id={`${uid}-grad-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className={styles.areaStopTop} style={{ stopColor: s.color }} />
              <stop offset="100%" className={styles.areaStopBottom} style={{ stopColor: s.color }} />
            </linearGradient>
          ))}
          {/* The bars' body: full colour at the top, a step darker at the base — reads as a lit, plastic body */}
          {series.map((s) => (
            <linearGradient key={s.key} id={`${uid}-bar-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" className={styles.barStopTop} style={{ stopColor: s.color }} />
              <stop offset="100%" className={styles.barStopBottom} style={{ stopColor: s.color }} />
            </linearGradient>
          ))}
        </defs>
        {bars ? (
          labels.map((_, i) => {
            // Wider gaps than the hairline: the bars read as points, not as a histogram block
            const barW = Math.max(1, step > 6 ? step - 3 : step - 1);
            const b = x(i) - barW / 2;
            const y = yOf(0);
            const y0 = y(0);
            let sum = 0;
            const segments = series.map((s) => {
              const bottom = y(sum);
              sum += s.values[i] ?? 0;
              return { key: s.key, top: y(sum), bottom };
            });
            const yr = y(sum);
            // Rounded cap over the whole stack top via one path; the segments under it stay square
            const radius = Math.min(3, barW / 2, Math.max(y0 - yr, 0.1) / 2);
            const cap = `M${b},${yr + radius}a${radius},${radius} 0 0 1 ${radius},-${radius}h${barW - 2 * radius}a${radius},${radius} 0 0 1 ${radius},${radius}V${y0}h-${barW}Z`;
            return (
              <g key={i}>
                {segments.map((seg) => (
                  <rect
                    key={seg.key}
                    x={b}
                    y={seg.top}
                    width={barW}
                    height={Math.max(0, seg.bottom - seg.top)}
                    fill={`url(#${uid}-bar-${seg.key})`}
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
          series.map((s, k) => {
            const line = lineOf(k);
            const strokeWidth = compact ? 1.5 : 2;
            return (
              <g key={s.key}>
                {runsOf(k).map(([a, b]) => <path key={a} d={area(k, a, b)} fill={`url(#${uid}-grad-${s.key})`} />)}
                {line.solid && <path d={line.solid} fill="none" stroke={s.color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />}
                {line.dashed && <path className={styles.gapLine} d={line.dashed} fill="none" stroke={s.color} strokeWidth={strokeWidth} strokeLinejoin="round" />}
                {line.dots.map((i) => <circle key={i} cx={x(i)} cy={yOf(k)(s.values[i] as number)} r={strokeWidth + 0.5} fill={s.color} />)}
              </g>
            );
          })
        )}
        {Array.from({ length: gridLines + 1 }, (_, i) => {
          const yy = MARGIN.top + (i / gridLines) * innerH;
          return (
            <line key={i} className={styles.grid} x1={MARGIN.left} x2={WIDTH - MARGIN.right} y1={yy} y2={yy} />
          );
        })}
        {bars && Array.from({ length: gridLines + 1 }, (_, i) => (
          <text key={i} className={styles.axis} x={MARGIN.left - 8} y={MARGIN.top + (i / gridLines) * innerH + 4} textAnchor="end">
            {formatInt(Math.round(stackedMax * (1 - i / gridLines)))}
          </text>
        ))}
        {baseline === 'zero' && (
          <text className={styles.axis} x={MARGIN.left - 8} y={MARGIN.top + innerH + 4} textAnchor="end">0</text>
        )}
        {tickIdx.map((i) => (
          <text key={i} className={styles.axis} x={x(i)} y={HEIGHT - 6} textAnchor={!band && i === 0 ? 'start' : !band && i === points - 1 ? 'end' : 'middle'}>
            {labels[i]}
          </text>
        ))}
        {shown !== null && (
          <g aria-hidden="true">
            <line className={styles.cursor} x1={x(shown)} x2={x(shown)} y1={MARGIN.top} y2={MARGIN.top + innerH} />
            {!bars && series.map((s, k) => s.values[shown] !== null && (
              <circle
                key={s.key}
                className={styles.cursorDot}
                cx={x(shown)}
                cy={yOf(k)(s.values[shown] as number)}
                r={4}
                stroke={s.color}
              />
            ))}
          </g>
        )}
      </svg>
      {shown !== null && (
        <ChartTooltip tip={tip} className={styles.tipLayout}>
          <span className={styles.tipDate}>{labels[shown]}</span>
          {notes?.[shown] && <span className={styles.tipNote}>{notes[shown]}</span>}
          {series.map((s) => (
            <span key={s.key} className={styles.tipRow}>
              <span className={styles.tipSeries}><span className={styles.tipDot} style={{ background: s.color }} />{s.label}</span>
              <strong>{s.values[shown] === null ? '–' : formatValue(s.values[shown] as number)}</strong>
            </span>
          ))}
        </ChartTooltip>
      )}
    </div>
  );
}
