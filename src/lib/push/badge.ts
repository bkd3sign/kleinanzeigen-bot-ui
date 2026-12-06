import type { BadgeSources } from './types';

type Counter = (ws: string) => number;

// Registered from instrumentation and read from routes (separate bundles): share via globalThis.
const g = globalThis as unknown as { __pushBadgeSources?: Map<keyof BadgeSources, Counter> };

function registry(): Map<keyof BadgeSources, Counter> {
  return (g.__pushBadgeSources ??= new Map());
}

export function registerBadgeSource(name: keyof BadgeSources, count: Counter): void {
  registry().set(name, count);
}

/** Sum of the registered counters of the selected sources; unregistered sources count 0. */
export function badgeCount(ws: string, sources: BadgeSources): number {
  let total = 0;
  for (const [name, count] of registry()) {
    if (!sources[name]) continue;
    const n = count(ws);
    if (Number.isFinite(n) && n > 0) total += Math.floor(n);
  }
  return total;
}
