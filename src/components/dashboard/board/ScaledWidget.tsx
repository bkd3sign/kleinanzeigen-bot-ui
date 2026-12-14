'use client';

import { memo, useLayoutEffect, useRef, useState } from 'react';
import { PanelFlush } from '@/components/ui';
import type { WidgetSize } from '@/lib/dashboard/widget-types';
import type { DashboardData, WidgetDefinition } from '../widgets/types';
import { WidgetErrorBoundary } from './WidgetErrorBoundary';
import styles from './ScaledWidget.module.scss';

/** Width the widget is laid out at for each size, in px; it is then scaled down to the width of its box. */
const REFERENCE_WIDTH: Record<WidgetSize, number> = { s: 380, m: 590, l: 1200 };

interface ScaledWidgetProps {
  widget: WidgetDefinition;
  size: WidgetSize;
  data: DashboardData;
  /** The box around it is the frame: the widget's card drops its own border, radius, shadow and fill */
  flush?: boolean;
}

/** The real widget at its reference width, scaled down to the width of the box around it; not interactive. */
export const ScaledWidget = memo(function ScaledWidget({ widget, size, data, flush = false }: ScaledWidgetProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const canvas = canvasRef.current;
    if (!viewport || !canvas) return;
    const update = () => {
      const width = viewport.clientWidth;
      const height = canvas.offsetHeight;
      setMeasured((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [size, widget.id]);

  const referenceWidth = REFERENCE_WIDTH[size];
  const scale = measured.width > 0 ? Math.min(1, measured.width / referenceWidth) : 1;
  const { Component } = widget;
  return (
    <div ref={viewportRef} className={styles.viewport} style={measured.height > 0 ? { height: measured.height * scale } : undefined}>
      <div
        ref={canvasRef}
        className={styles.canvas}
        style={{ width: referenceWidth, transform: `scale(${scale})`, marginInline: scale < 1 ? 0 : 'auto' }}
        data-preview-size={size}
        data-preview-widget={widget.id}
        inert
      >
        <WidgetErrorBoundary title={widget.title}>
          {flush ? <PanelFlush><Component data={data} size={size} /></PanelFlush> : <Component data={data} size={size} />}
        </WidgetErrorBoundary>
      </div>
    </div>
  );
});
