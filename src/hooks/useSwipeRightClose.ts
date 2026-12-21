import { useCallback, useEffect, useRef, type PointerEvent, type RefObject } from 'react';

/** Distance in px a side drawer must be pulled right before letting go closes it. */
const CLOSE_DISTANCE = 80;
/** Movement in px before a gesture counts as a horizontal drag (a vertical one scrolls the drawer instead). */
const DRAG_START = 10;

/**
 * Swipe-right to close for a drawer on the right edge: spread the returned handlers on the drawer
 * (give it `touch-action: pan-y`). The drawer follows the finger; released past CLOSE_DISTANCE it slides out and
 * `onClose` runs, otherwise it snaps back. Idle while `enabled` is false; the inline offset is cleared once the
 * drawer is hidden, so the close and the reset never fight over the same frame.
 */
export function useSwipeRightClose(drawerRef: RefObject<HTMLElement | null>, onClose: () => void, enabled: boolean) {
  const origin = useRef<{ x: number; y: number } | null>(null);
  const dragging = useRef(false);
  const offset = useRef(0);
  // The one transitionend handler waiting for the drawer's own slide
  const pending = useRef<((e: TransitionEvent) => void) | null>(null);

  const reset = useCallback(() => {
    const el = drawerRef.current;
    if (!el) return;
    if (pending.current) el.removeEventListener('transitionend', pending.current);
    pending.current = null;
    el.style.transition = '';
    el.style.transform = '';
  }, [drawerRef]);

  useEffect(() => {
    if (!enabled) reset();
  }, [enabled, reset]);

  /** Runs `done` when the drawer's own transform transition ends (not a child's, not another property's). */
  const afterSlide = useCallback((el: HTMLElement, done: () => void) => {
    if (pending.current) el.removeEventListener('transitionend', pending.current);
    const handler = (e: TransitionEvent) => {
      if (e.target !== el || e.propertyName !== 'transform') return;
      el.removeEventListener('transitionend', handler);
      pending.current = null;
      done();
    };
    pending.current = handler;
    el.addEventListener('transitionend', handler);
  }, []);

  const onPointerDown = useCallback((e: PointerEvent) => {
    if (!enabled) return;
    origin.current = { x: e.clientX, y: e.clientY };
    dragging.current = false;
    offset.current = 0;
  }, [enabled]);

  const onPointerMove = useCallback((e: PointerEvent) => {
    const start = origin.current;
    const el = drawerRef.current;
    if (!start || !el) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (!dragging.current) {
      // A vertical gesture belongs to the scrolling body: stop tracking it
      if (Math.abs(dy) > DRAG_START && Math.abs(dy) > Math.abs(dx)) { origin.current = null; return; }
      if (dx < DRAG_START) return;
      dragging.current = true;
      reset();
      el.setPointerCapture?.(e.pointerId);
      el.style.transition = 'none';
    }
    offset.current = Math.max(0, dx);
    el.style.transform = `translateX(${offset.current}px)`;
  }, [drawerRef, reset]);

  const onPointerEnd = useCallback(() => {
    const el = drawerRef.current;
    const wasDragging = dragging.current;
    origin.current = null;
    dragging.current = false;
    if (!el || !wasDragging) return;
    if (offset.current <= CLOSE_DISTANCE) {
      el.style.transition = 'transform var(--duration-medium) var(--ease-out)';
      el.style.transform = '';
      afterSlide(el, reset);
      return;
    }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { onClose(); return; }
    el.style.transition = 'transform var(--duration-medium) var(--ease-out)';
    el.style.transform = 'translateX(100%)';
    afterSlide(el, onClose);
  }, [drawerRef, onClose, reset, afterSlide]);

  return { onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd };
}
