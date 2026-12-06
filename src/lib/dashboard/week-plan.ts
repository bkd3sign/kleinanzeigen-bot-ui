import { getExpiryDate, getNextRepubDate, statsFor } from '@/lib/ads/status';
import { projectReposts } from '@/lib/ads/pricing';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';

const DAY_MS = 86_400_000;
const DAYS = 7;

export type PlanKind = 'repub' | 'price' | 'expiry';

export interface PlanItem {
  ad: AdListItem;
  kind: PlanKind;
  /** Overdue note with the missed date for a late repost. */
  detail?: string;
  /** Price before and after a price step (kind `price`). */
  step?: { from: number; to: number };
}

export interface PlanDay {
  date: Date;
  items: PlanItem[];
}

/** Kinds in display order. */
export const PLAN_KINDS: readonly PlanKind[] = ['repub', 'price', 'expiry'];

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Price step of the repost on `repostDate`; null when that repost does not reduce the price. */
function priceStepOn(ad: AdListItem, repostDate: Date): { from: number; to: number } | null {
  for (const step of projectReposts(ad, 10)) {
    if (!step.isPast && step.reducedBy != null && isSameDay(step.date, repostDate)) return { from: step.price + step.reducedBy, to: step.price };
  }
  return null;
}

/**
 * The next 7 days: reposts (late ones count for today), the price steps they carry, and platform end dates.
 * Inactive ads and ads without a repost interval have no reposts.
 */
export function weekPlan(ads: readonly AdListItem[], statsData: StatsResponse | undefined, now: Date = new Date()): PlanDay[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days: PlanDay[] = Array.from({ length: DAYS }, (_, d) => ({ date: new Date(today.getFullYear(), today.getMonth(), today.getDate() + d), items: [] }));
  const windowEnd = today.getTime() + DAYS * DAY_MS;
  const dayOf = (date: Date) => days.find((day) => isSameDay(day.date, date));

  for (const ad of ads) {
    if (ad.active === false || !ad.republication_interval) continue;
    const first = getNextRepubDate(ad);
    if (!first) continue;
    if (first.getTime() < today.getTime()) {
      days[0].items.push({ ad, kind: 'repub', detail: `überfällig seit ${first.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' })}` });
      continue;
    }
    for (let repub = first; repub.getTime() <= windowEnd; repub = new Date(repub.getTime() + ad.republication_interval * DAY_MS)) {
      const day = dayOf(repub);
      if (!day) continue;
      day.items.push({ ad, kind: 'repub' });
      const step = priceStepOn(ad, day.date);
      if (step) day.items.push({ ad, kind: 'price', step });
    }
  }

  for (const ad of ads) {
    if (!ad.id || ad.active === false) continue;
    const expiry = getExpiryDate(ad, statsFor(ad, statsData));
    if (!expiry) continue;
    dayOf(expiry.date)?.items.push({ ad, kind: 'expiry' });
  }
  return days;
}
