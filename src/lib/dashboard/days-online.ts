import { parseKaDate } from '@/lib/ads/status';

const DAY_MS = 86_400_000;

/**
 * Whole days since KA's activation date ("D.M.YYYY" from the stats), at least one;
 * `null` when the date is missing or malformed, so callers can show "–" instead of a wrong figure.
 */
export function daysOnline(activatedAt: string | null | undefined, now: number = Date.now()): number | null {
  const activated = parseKaDate(activatedAt);
  if (!activated) return null;
  return Math.max(1, Math.floor((now - activated.getTime()) / DAY_MS));
}
