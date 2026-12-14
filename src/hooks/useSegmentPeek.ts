'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';

/**
 * Hover, focus and tap state of the segments of a chart. `shownKey` is the segment to describe: the hovered or focused
 * one, else the tapped (pinned) one. A tap outside the chart (`ref`) releases the pinned segment.
 */
export function useSegmentPeek<K extends string>() {
  const [peek, setPeek] = useState<K | null>(null);
  const [pinned, setPinned] = useState<K | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pinned) return;
    const reset = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) setPinned(null);
    };
    document.addEventListener('click', reset);
    return () => document.removeEventListener('click', reset);
  }, [pinned]);

  const segmentProps = useCallback((key: K, label: string) => {
    const toggle = (el: Element) => {
      const unpin = pinned === key;
      setPinned(unpin ? null : key);
      // Releasing the focus the tap gave the segment, so the middle really resets
      if (unpin) (el as SVGElement).blur?.();
    };
    return {
      tabIndex: 0,
      role: 'button' as const,
      'aria-pressed': pinned === key,
      'aria-label': label,
      onPointerEnter: (e: PointerEvent<SVGElement>) => { if (e.pointerType === 'mouse') setPeek(key); },
      onPointerLeave: () => setPeek(null),
      onFocus: () => setPeek(key),
      onBlur: () => setPeek(null),
      onClick: (e: MouseEvent<SVGElement>) => toggle(e.currentTarget),
      onKeyDown: (e: KeyboardEvent<SVGElement>) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle(e.currentTarget);
        }
      },
    };
  }, [pinned]);

  return { ref, shownKey: peek ?? pinned, segmentProps };
}
