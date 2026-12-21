import { useLayoutEffect, useRef, useState } from 'react';

/** The nearest ancestor that scrolls sideways; null when none does. */
function scrollParentOf(el: HTMLElement): HTMLElement | null {
  for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowX;
    if (overflow === 'auto' || overflow === 'scroll') return node;
  }
  return null;
}

/**
 * Width of the part of the surroundings the element can be seen in: the client width of its sideways-scrolling
 * ancestor (the table card), else of its parent. Null until measured. Lets a block inside a wide scrolling table
 * keep to the visible part: pin it with `position: sticky; left: 0` and this width.
 */
export function useVisibleWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const target = el && (scrollParentOf(el) ?? el.parentElement);
    if (!target) return;
    const measure = () => setWidth(target.clientWidth > 0 ? target.clientWidth : null);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  return [ref, width] as const;
}
