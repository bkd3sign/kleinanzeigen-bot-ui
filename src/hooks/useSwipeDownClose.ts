import { useCallback, useRef, type RefObject, type TouchEvent } from 'react';

/** Distance in px a bottom sheet must be pulled down before letting go closes it. */
const CLOSE_DISTANCE = 80;

/**
 * Swipe-down to close for a bottom sheet: spread the returned handlers on the drag area (grabber + header).
 * The sheet follows the finger; released past CLOSE_DISTANCE it slides out and `onClose` runs, otherwise it snaps back.
 */
export function useSwipeDownClose(sheetRef: RefObject<HTMLElement | null>, onClose: () => void) {
  const startY = useRef<number | null>(null);
  const offset = useRef(0);

  const onTouchStart = useCallback((e: TouchEvent) => {
    startY.current = e.touches[0].clientY;
    offset.current = 0;
    if (sheetRef.current) sheetRef.current.style.transition = 'none';
  }, [sheetRef]);

  const onTouchMove = useCallback((e: TouchEvent) => {
    if (startY.current === null || !sheetRef.current) return;
    offset.current = Math.max(0, e.touches[0].clientY - startY.current);
    sheetRef.current.style.transform = `translateY(${offset.current}px)`;
  }, [sheetRef]);

  const onTouchEnd = useCallback(() => {
    const sheet = sheetRef.current;
    startY.current = null;
    if (!sheet) return;
    sheet.style.transition = 'transform var(--duration-medium) var(--ease-out)';
    if (offset.current > CLOSE_DISTANCE) {
      sheet.style.transform = 'translateY(100%)';
      sheet.addEventListener('transitionend', onClose, { once: true });
    } else {
      sheet.style.transform = '';
    }
  }, [sheetRef, onClose]);

  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: onTouchEnd };
}
