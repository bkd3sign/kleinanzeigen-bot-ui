'use client';

import { useLayoutEffect, type RefObject } from 'react';

/**
 * Marks which edges of a horizontally scrolling track still hide content (`data-fade="start end"`); the global
 * `scrollFadeX` class fades those edges on phones.
 */
export function useScrollFade(trackRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const update = () => {
      const max = track.scrollWidth - track.clientWidth;
      const edges = [track.scrollLeft > 1 && 'start', max - track.scrollLeft > 1 && 'end'].filter(Boolean).join(' ');
      if (edges) track.setAttribute('data-fade', edges);
      else track.removeAttribute('data-fade');
    };
    update();
    track.addEventListener('scroll', update, { passive: true });
    // The track keeps its size when only its content grows or shrinks (late web font, changed labels): watch the items too
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    observer?.observe(track);
    for (const child of Array.from(track.children)) observer?.observe(child);
    // Items added later (a count badge appears, a segment is added) are watched as well
    const added = typeof MutationObserver === 'undefined' ? null : new MutationObserver((records) => {
      for (const record of records) for (const node of Array.from(record.addedNodes)) if (node instanceof Element) observer?.observe(node);
      update();
    });
    added?.observe(track, { childList: true });
    return () => {
      track.removeEventListener('scroll', update);
      observer?.disconnect();
      added?.disconnect();
    };
  }, [trackRef]);
}
