'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { haptic } from '@/lib/pwa/haptics';

export const LONG_PRESS_MS = 350;
const MOVE_SLOP_PX = 10;
/** Attribute the tiles carry so the hook can tell which tile is under the finger. */
export const REORDER_INDEX_ATTR = 'data-reorder-index';

export interface PointerHandlers {
  onPointerDown: (e: React.PointerEvent) => void;
  onPointerMove: (e: React.PointerEvent) => void;
  onPointerUp: (e: React.PointerEvent) => void;
  onPointerCancel: (e: React.PointerEvent) => void;
}

function tileIndexAt(x: number, y: number, count: number): number | null {
  const el = document.elementFromPoint?.(x, y);
  const raw = el?.closest(`[${REORDER_INDEX_ATTR}]`)?.getAttribute(REORDER_INDEX_ATTR);
  if (raw == null) return null;
  const index = Number(raw);
  return Number.isInteger(index) && index >= 0 && index < count ? index : null;
}

const swallowClick = (e: Event) => { e.stopPropagation(); e.preventDefault(); };

/**
 * Long-press (touch only) drag reorder. The page keeps scrolling until the press has been held still for
 * 350 ms; a finger that moves earlier is a scroll and cancels the press. The mouse keeps the HTML5 drag.
 */
export function useTouchReorder(count: number, onMove: (from: number, to: number) => void) {
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const press = useRef<{ index: number; pointerId: number; x: number; y: number } | null>(null);
  const dragging = useRef<number | null>(null);
  const over = useRef<number | null>(null);
  const countRef = useRef(count);
  countRef.current = count;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;

  const clearTimer = useCallback(() => {
    clearTimeout(timer.current ?? undefined);
    timer.current = null;
  }, []);

  const finish = useCallback((commitMove: boolean) => {
    clearTimer();
    const from = dragging.current;
    const to = over.current;
    const wasDragging = from !== null;
    press.current = null;
    dragging.current = null;
    over.current = null;
    setDraggingIndex(null);
    setOverIndex(null);
    if (wasDragging) {
      // The lift that ends a drag also produces a click on the tile: do not open the preview.
      window.addEventListener('click', swallowClick, true);
      setTimeout(() => window.removeEventListener('click', swallowClick, true), 50);
    }
    if (commitMove && from !== null && to !== null && to !== from) onMoveRef.current(from, to);
  }, [clearTimer]);

  // iOS Safari only honours a non-passive touchmove listener that exists when the touch starts, so it is registered
  // as soon as the grid is in the page (never at the first long press) and vetoes scrolling only while a drag is active.
  // It sits on the grid, not the window: scrolling elsewhere on the page never runs it.
  const veto = useCallback((e: TouchEvent) => { if (dragging.current !== null && e.cancelable) e.preventDefault(); }, []);
  const gridEl = useRef<HTMLElement | null>(null);
  const gridRef = useCallback((el: HTMLElement | null) => {
    gridEl.current?.removeEventListener('touchmove', veto);
    gridEl.current = el;
    el?.addEventListener('touchmove', veto, { passive: false });
  }, [veto]);
  useEffect(() => clearTimer, [clearTimer]);

  const bind = useCallback((index: number): PointerHandlers => ({
    onPointerDown: (e) => {
      if (e.pointerType !== 'touch' || press.current) return;
      if ((e.target as HTMLElement).closest?.('button')) return;
      press.current = { index, pointerId: e.pointerId, x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => {
        timer.current = null;
        dragging.current = index;
        setDraggingIndex(index);
        // The scroll veto lives on the listener registered at mount (above).
        haptic('tap');
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e) => {
      const p = press.current;
      if (!p || p.pointerId !== e.pointerId) return;
      if (dragging.current === null) {
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_SLOP_PX) {
          // The page is scrolling: not a press.
          clearTimer();
          press.current = null;
        }
        return;
      }
      const target = tileIndexAt(e.clientX, e.clientY, countRef.current);
      const next = target !== null && target !== dragging.current ? target : null;
      if (next !== over.current) {
        over.current = next;
        setOverIndex(next);
      }
    },
    onPointerUp: (e) => {
      if (press.current?.pointerId === e.pointerId) finish(true);
    },
    onPointerCancel: (e) => {
      if (press.current?.pointerId === e.pointerId) finish(false);
    },
  }), [clearTimer, finish]);

  return { bind, gridRef, draggingIndex, overIndex };
}
