import { isExpired, statsFor } from '@/lib/ads/status';
import { formatInt } from '@/lib/format-number';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';

/** Why an ad stays out of the dashboard figures: not published, gone from Kleinanzeigen, switched off or past its end date. */
export type UncountedReason = 'draft' | 'orphaned' | 'inactive' | 'expired';

/** Reason an ad does not count, null when it does (active, reserved, expiring soon, changed). Same order as the status badge. */
export function uncountedReason(ad: AdListItem, statsData?: StatsResponse): UncountedReason | null {
  if (!ad.id && !ad.is_archived) return 'draft';
  if (ad.is_orphaned) return 'orphaned';
  if (ad.active === false || ad.is_archived) return 'inactive';
  if (isExpired(ad, statsFor(ad, statsData))) return 'expired';
  return null;
}

export interface CountedAds {
  /** The ads the figures are built from. */
  counted: AdListItem[];
  /** Ads left out, per reason; only reasons that occur. */
  uncounted: Partial<Record<UncountedReason, number>>;
}

/** Splits the ads into the counted ones and the left-out ones, so drafts and dead copies never inflate the figures. */
export function countedAds(ads: readonly AdListItem[], statsData?: StatsResponse): CountedAds {
  const counted: AdListItem[] = [];
  const uncounted: Partial<Record<UncountedReason, number>> = {};
  for (const ad of ads) {
    const reason = uncountedReason(ad, statsData);
    if (reason) uncounted[reason] = (uncounted[reason] ?? 0) + 1;
    else counted.push(ad);
  }
  return { counted, uncounted };
}

const REASON_ORDER: readonly UncountedReason[] = ['draft', 'orphaned', 'inactive', 'expired'];
const reasonText = (reason: UncountedReason, n: number): string =>
  reason === 'draft' ? (n === 1 ? 'Entwurf' : 'Entwürfe') : { orphaned: 'verwaist', inactive: 'deaktiviert', expired: 'abgelaufen' }[reason];

/** „3 weitere Anzeigen nicht gezählt (1 Entwurf, 2 abgelaufen)“; null when every ad counts. */
export function uncountedNote(uncounted: CountedAds['uncounted']): string | null {
  const parts = REASON_ORDER.flatMap((r) => (uncounted[r] ? [`${formatInt(uncounted[r])} ${reasonText(r, uncounted[r])}`] : []));
  const total = REASON_ORDER.reduce((sum, r) => sum + (uncounted[r] ?? 0), 0);
  if (total === 0) return null;
  return `${formatInt(total)} ${total === 1 ? 'weitere Anzeige' : 'weitere Anzeigen'} nicht gezählt (${parts.join(', ')})`;
}
