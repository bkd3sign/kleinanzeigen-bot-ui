'use client';

import { useCallback, useSyncExternalStore } from 'react';

/** Above the phone breakpoint (≥561px), where the ads table's fixed column widths apply. */
const ABOVE_PHONE = 561;

/** True when the window is at least `minWidth` px wide (default: above the phone breakpoint); true on the server. */
export function useIsWide(minWidth: number = ABOVE_PHONE): boolean {
  const query = `(min-width: ${minWidth}px)`;
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== 'function') return () => {};
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
    () => true,
  );
}
