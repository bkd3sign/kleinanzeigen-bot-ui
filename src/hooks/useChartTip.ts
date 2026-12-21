'use client';

import { useEffect, type CSSProperties, type RefObject } from 'react';
import { placeChartTooltip, placeChartTooltipBox, type TooltipSide } from '@/lib/tooltip-position';

/** Position of a chart tooltip: the `--tip-*` custom properties the `chart-tooltip` mixin reads, and the side it opens on. */
export interface ChartTip {
  style: CSSProperties;
  side: TooltipSide;
}

interface ChartTipOptions {
  boxRef: RefObject<HTMLElement | null>;
  /** A point is selected: the tooltip is shown and a tap outside may close it. */
  open: boolean;
  close: () => void;
  /** `outside`: a tap on the chart keeps the tooltip. `any`: the next tap anywhere closes it. */
  dismiss?: 'outside' | 'any';
  /** Pointer line of the selected point (0 while nothing is selected). */
  pointX: number;
  /** Wanted width; a narrow chart makes the tooltip span the box. */
  width: number;
  boxWidth: number;
  /** Wanted top edge and about how tall the tooltip is. */
  top: number;
  height: number;
  boxHeight: number;
}

/** Placement and tap-away closing shared by the chart tooltips; `ChartTooltip` renders the box. */
export function useChartTip({ boxRef, open, close, dismiss = 'outside', pointX, width, boxWidth, top, height, boxHeight }: ChartTipOptions): ChartTip {
  useEffect(() => {
    if (!open) return;
    if (dismiss === 'any') {
      window.addEventListener('pointerdown', close);
      return () => window.removeEventListener('pointerdown', close);
    }
    const onDown = (e: PointerEvent) => { if (!boxRef.current?.contains(e.target as Node)) close(); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open, dismiss, close, boxRef]);

  const tipWidth = Math.min(width, boxWidth);
  const at = placeChartTooltip(pointX, tipWidth, boxWidth);
  const box = placeChartTooltipBox(top, height, boxHeight);
  return {
    side: at.side,
    style: { '--tip-x': `${at.x}px`, '--tip-y': `${box.top}px`, '--tip-max-h': `${box.maxHeight}px`, '--tip-w': `${tipWidth}px` } as CSSProperties,
  };
}
