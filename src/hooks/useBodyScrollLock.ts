'use client';

import { useLayoutEffect } from 'react';

// Open overlays holding the lock, and what the page had before the first of them
let holders = 0;
let restore = '';

/**
 * Keeps the page behind an overlay from scrolling while `active`. Counted, so overlays can open and close in any order;
 * applied before paint, so positions measured right after (a panel under its trigger) already see the final layout.
 */
export function useBodyScrollLock(active: boolean): void {
  useLayoutEffect(() => {
    if (!active) return;
    if (holders === 0) {
      restore = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    holders += 1;
    return () => {
      holders -= 1;
      if (holders === 0) document.body.style.overflow = restore;
    };
  }, [active]);
}
