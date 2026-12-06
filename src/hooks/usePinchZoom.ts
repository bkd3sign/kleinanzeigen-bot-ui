'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
export const DOUBLE_TAP_SCALE = 2.5;
const BUTTON_STEP = 1.5;
const DOUBLE_TAP_MS = 300;
const TAP_SLOP_PX = 10;
const SWIPE_SIDE_PX = 50;
const SWIPE_DOWN_PX = 120;
const SNAP_BACK_SCALE = 1.02;

export type SwipeDirection = 'left' | 'right' | 'down';

interface Transform { scale: number; x: number; y: number }
interface Point { x: number; y: number }

const IDENTITY: Transform = { scale: 1, x: 0, y: 0 };

const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

/** Keeps a scaled element covering its own layout box: translation is limited to half of the enlarged overhang. */
export function clampTransform(t: Transform, width: number, height: number): Transform {
  const scale = clampScale(t.scale);
  if (scale <= MIN_SCALE) return IDENTITY;
  const maxX = (width * (scale - 1)) / 2;
  const maxY = (height * (scale - 1)) / 2;
  return {
    scale,
    x: Math.min(maxX, Math.max(-maxX, t.x)),
    y: Math.min(maxY, Math.max(-maxY, t.y)),
  };
}

interface Options {
  /** Single-finger flick while not zoomed: sideways (`left` = towards the next image) or down. Not fired for the mouse. */
  onSwipe?: (direction: SwipeDirection) => void;
  /** Element that listens for the gestures (default: the zoomed element): a larger area such as the backdrop. */
  surface?: RefObject<HTMLElement | null>;
}

/**
 * Pinch, pan and double-tap zoom for one element through Pointer Events. The caller applies the returned values
 * as CSS variables (`translate(x, y) scale(scale)`, origin centre) and sets `touch-action: none` on the element.
 */
export function usePinchZoom(ref: RefObject<HTMLElement | null>, options: Options = {}) {
  const surfaceRef = options.surface;
  const [transform, setTransform] = useState<Transform>(IDENTITY);
  const transformRef = useRef(transform);
  const onSwipeRef = useRef(options.onSwipe);
  onSwipeRef.current = options.onSwipe;

  const commit = useCallback((next: Transform) => {
    transformRef.current = next;
    setTransform(next);
  }, []);

  const size = useCallback((): { w: number; h: number } => {
    const el = ref.current;
    return { w: el?.offsetWidth ?? 0, h: el?.offsetHeight ?? 0 };
  }, [ref]);

  const reset = useCallback(() => commit(IDENTITY), [commit]);

  const zoomBy = useCallback((factor: number) => {
    const t = transformRef.current;
    const scale = clampScale(t.scale * factor);
    const ratio = scale / t.scale;
    const { w, h } = size();
    commit(clampTransform({ scale, x: t.x * ratio, y: t.y * ratio }, w, h));
  }, [commit, size]);
  const zoomIn = useCallback(() => zoomBy(BUTTON_STEP), [zoomBy]);
  const zoomOut = useCallback(() => zoomBy(1 / BUTTON_STEP), [zoomBy]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const surface = surfaceRef?.current ?? el;

    const pointers = new Map<number, Point>();
    // Layout centre of the element (its rect minus the current translation): zoom origin.
    let centre: Point = { x: 0, y: 0 };
    let pinch: { dist: number; scale: number; qx: number; qy: number } | null = null;
    let pan: { px: number; py: number; x: number; y: number } | null = null;
    let tap: { time: number; x: number; y: number; moved: boolean; type: string; zoomed: boolean; onImage: boolean } | null = null;
    let lastTap: { time: number; x: number; y: number } | null = null;

    const layoutCentre = (): Point => {
      const r = el.getBoundingClientRect();
      const t = transformRef.current;
      return { x: r.left + r.width / 2 - t.x, y: r.top + r.height / 2 - t.y };
    };
    const midpoint = (): Point => {
      const [a, b] = [...pointers.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    const spread = (): number => {
      const [a, b] = [...pointers.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    const startPan = () => {
      const [p] = [...pointers.values()];
      const t = transformRef.current;
      pan = { px: p.x, py: p.y, x: t.x, y: t.y };
    };
    const startPinch = () => {
      centre = layoutCentre();
      const t = transformRef.current;
      const m = midpoint();
      pinch = { dist: Math.max(spread(), 1), scale: t.scale, qx: (m.x - centre.x - t.x) / t.scale, qy: (m.y - centre.y - t.y) / t.scale };
      pan = null;
      tap = null;
    };

    // A drag or pinch ends with a click on whatever lies under the finger: the backdrop would close the preview.
    const swallowNextClick = () => {
      const stop = (ev: Event) => { ev.stopPropagation(); ev.preventDefault(); };
      surface.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => surface.removeEventListener('click', stop, { capture: true }), 50);
    };

    const onDown = (e: PointerEvent) => {
      // Buttons on the surface keep their own clicks.
      if ((e.target as Element | null)?.closest?.('button')) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      // Capture on what was pressed: since Chromium 135 the click is retargeted to the capture target, so capturing on the
      // surface sent a tap on the counter or between the zoom buttons to the backdrop's close handler.
      try { (e.target instanceof Element ? e.target : surface).setPointerCapture?.(e.pointerId); } catch { /* pointer already gone */ }
      if (pointers.size === 2) {
        startPinch();
      } else if (pointers.size === 1) {
        startPan();
        tap = {
          time: e.timeStamp, x: e.clientX, y: e.clientY, moved: false, type: e.pointerType,
          zoomed: transformRef.current.scale > 1, onImage: el.contains(e.target as Node),
        };
      }
    };

    const onMove = (e: PointerEvent) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const { w, h } = size();
      if (pointers.size >= 2 && pinch) {
        const m = midpoint();
        const scale = clampScale(pinch.scale * (spread() / pinch.dist));
        commit(clampTransform({ scale, x: m.x - centre.x - scale * pinch.qx, y: m.y - centre.y - scale * pinch.qy }, w, h));
        return;
      }
      if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TAP_SLOP_PX) tap.moved = true;
      if (pan && transformRef.current.scale > 1) {
        const t = transformRef.current;
        commit(clampTransform({ scale: t.scale, x: pan.x + e.clientX - pan.px, y: pan.y + e.clientY - pan.py }, w, h));
      }
    };

    const finishSingle = (e: PointerEvent) => {
      const gesture = tap;
      tap = null;
      if (!gesture) return;
      const dx = e.clientX - gesture.x;
      const dy = e.clientY - gesture.y;
      if (!gesture.moved) {
        if (!gesture.onImage) return;
        if (e.timeStamp - gesture.time > DOUBLE_TAP_MS) return;
        const prev = lastTap;
        if (prev && e.timeStamp - prev.time <= DOUBLE_TAP_MS && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) <= TAP_SLOP_PX * 3) {
          lastTap = null;
          toggleZoomAt(e.clientX, e.clientY);
        } else {
          lastTap = { time: e.timeStamp, x: e.clientX, y: e.clientY };
        }
        return;
      }
      lastTap = null;
      swallowNextClick();
      if (gesture.zoomed || gesture.type === 'mouse') return;
      if (dy > SWIPE_DOWN_PX && dy > Math.abs(dx)) onSwipeRef.current?.('down');
      else if (Math.abs(dx) >= SWIPE_SIDE_PX && Math.abs(dx) > Math.abs(dy)) onSwipeRef.current?.(dx < 0 ? 'left' : 'right');
    };

    const toggleZoomAt = (clientX: number, clientY: number) => {
      if (transformRef.current.scale > 1) { commit(IDENTITY); return; }
      const c = layoutCentre();
      const px = clientX - c.x;
      const py = clientY - c.y;
      const { w, h } = size();
      commit(clampTransform({ scale: DOUBLE_TAP_SCALE, x: px * (1 - DOUBLE_TAP_SCALE), y: py * (1 - DOUBLE_TAP_SCALE) }, w, h));
    };

    const release = (e: PointerEvent, cancelled: boolean) => {
      if (!pointers.has(e.pointerId)) return;
      const wasPinching = pointers.size >= 2;
      pointers.delete(e.pointerId);
      try { el.releasePointerCapture?.(e.pointerId); surface.releasePointerCapture?.(e.pointerId); } catch { /* already released */ }
      if (wasPinching) {
        pinch = null;
        tap = null;
        swallowNextClick();
        if (transformRef.current.scale < SNAP_BACK_SCALE) commit(IDENTITY);
        if (pointers.size === 1) startPan();
        return;
      }
      pan = null;
      if (cancelled) { tap = null; return; }
      finishSingle(e);
    };
    const onUp = (e: PointerEvent) => release(e, false);
    const onCancel = (e: PointerEvent) => release(e, true);

    surface.addEventListener('pointerdown', onDown);
    surface.addEventListener('pointermove', onMove);
    surface.addEventListener('pointerup', onUp);
    surface.addEventListener('pointercancel', onCancel);
    return () => {
      surface.removeEventListener('pointerdown', onDown);
      surface.removeEventListener('pointermove', onMove);
      surface.removeEventListener('pointerup', onUp);
      surface.removeEventListener('pointercancel', onCancel);
    };
  }, [ref, surfaceRef, commit, size]);

  return { scale: transform.scale, x: transform.x, y: transform.y, isZoomed: transform.scale > 1, reset, zoomIn, zoomOut };
}
