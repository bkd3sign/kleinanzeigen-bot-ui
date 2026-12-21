// Size estimate of the account history per retention period, from one measured workspace.
import { ACCOUNT_RETENTION_OPTIONS, periodMonths } from './retention-periods';
import { REGISTRY } from './registry';
import type { WorkspaceSize } from '@/types/storage';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Shorter spans say too little about the growth per day. */
const MIN_SPAN_DAYS = 7;

/**
 * Estimated size of the account history for every period, extrapolated from how fast the measured datasets grew.
 * Datasets with a fixed maximum count once; a period is null when it never expires or the history is too short to tell.
 */
export function accountHistoryEstimates(size: WorkspaceSize | null, now: Date = new Date()): Record<string, number | null> {
  const account = new Map(REGISTRY.filter(e => e.group === 'account').map(e => [e.name, e]));
  let growing = 0;
  let fixed = 0;
  let oldest: string | null = null;
  for (const stat of size?.datasets ?? []) {
    const entry = account.get(stat.name);
    if (!entry) continue;
    if (typeof entry.keep === 'object' && entry.keep.max !== undefined) {
      fixed += stat.bytes;
    } else {
      growing += stat.bytes;
      if (stat.oldest && (oldest === null || stat.oldest < oldest)) oldest = stat.oldest;
    }
  }
  const spanDays = oldest ? (now.getTime() - new Date(oldest).getTime()) / DAY_MS : 0;
  const perDay = spanDays >= MIN_SPAN_DAYS ? growing / spanDays : null;
  return Object.fromEntries(ACCOUNT_RETENTION_OPTIONS.map((o) => {
    const months = periodMonths(o);
    return [o, perDay === null || !Number.isFinite(months) ? null : Math.round(months * 30.4 * perDay + fixed)];
  }));
}
