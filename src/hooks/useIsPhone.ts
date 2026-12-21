'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';

const PHONE_QUERY = '(max-width: 560px)';
function subscribe(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {};
  const mql = window.matchMedia(PHONE_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}

/** Runs `onChange` whenever the window crosses the phone breakpoint, in either direction. */
export function useOnPhoneBreakpointChange(onChange: () => void): void {
  const latest = useRef(onChange);
  useEffect(() => { latest.current = onChange; });
  useEffect(() => subscribe(() => latest.current()), []);
}

/** True on phone widths (≤560px, the app's phone breakpoint); false on the server and before hydration. */
export function useIsPhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches,
    () => false,
  );
}
