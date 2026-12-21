// Retention periods an admin can pick; pure, so the settings page and the server share one list.

/** Periods for the ad history and price suggestions. */
export const ADS_RETENTION_OPTIONS = ['1m', '3m', '6m', '1y', '2y', '5y', 'unlimited'] as const;
/** Periods for reputation, quota, message counts and bot runs. */
export const ACCOUNT_RETENTION_OPTIONS = ['1m', '6m', '1y', '2y', '5y', 'unlimited'] as const;

const PERIOD = /^(\d+)([my])$/;

/** Length of a period in months; infinite when nothing expires. */
export function periodMonths(value: string): number {
  const m = PERIOD.exec(value);
  if (!m) return Infinity;
  return Number(m[1]) * (m[2] === 'y' ? 12 : 1);
}

/** Whether switching from `from` to `to` keeps less history than before. */
export function isShorter(from: string, to: string): boolean {
  return periodMonths(to) < periodMonths(from);
}

/** The next shorter option of a list, or null when `value` is already the shortest. */
export function nextShorter(options: readonly string[], value: string): string | null {
  const shorter = options.filter(o => periodMonths(o) < periodMonths(value));
  return shorter.length > 0 ? shorter.reduce((a, b) => (periodMonths(a) >= periodMonths(b) ? a : b)) : null;
}

/** Dropdown text of a period. */
export function periodLabel(value: string): string {
  const m = PERIOD.exec(value);
  if (!m) return 'Unbegrenzt';
  const n = Number(m[1]);
  if (m[2] === 'm') return n === 1 ? '1 Monat' : `${n} Monate`;
  return n === 1 ? '1 Jahr' : `${n} Jahre`;
}

/** Bytes one ad adds to the history per day (measured on the largest real file: 129 B per entry). */
export const BYTES_PER_AD_DAY = 129;

/** Estimated size of the ad history for a period and an ad count; null when the period never expires. */
export function estimateAdHistoryBytes(value: string, adCount: number): number | null {
  const months = periodMonths(value);
  if (!Number.isFinite(months)) return null;
  return Math.round(months * 30.4 * adCount * BYTES_PER_AD_DAY);
}

/** Free disk space below which the app warns (bytes). */
export const LOW_DISK_BYTES = 500 * 1024 * 1024;
