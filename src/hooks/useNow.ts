'use client';

import { useEffect, useState } from 'react';

// The „vor N Min“ texts age while the page stays open.
const CLOCK_TICK_MS = 30_000;

/** Current time in ms, refreshed every 30 s — the one clock of every „Stand: vor N Min“ text. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  return now;
}
