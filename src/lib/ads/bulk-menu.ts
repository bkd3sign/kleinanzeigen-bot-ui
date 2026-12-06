import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';
import { isExpired, isExpiringSoon, kaStateFor, statsFor } from './status';

/** „Verlängern“ applies to a published ad that expires soon or has expired (single ⋮ menu and the bulk dock). */
export function isExtendable(ad: AdListItem, stats?: StatsResponse): boolean {
  const adStats = statsFor(ad, stats);
  return !!ad.id && (isExpiringSoon(ad, adStats) || isExpired(ad, adStats));
}

/** „Reservieren“ applies to a published ad Kleinanzeigen lists as active, when the installed bot has `reserve`. */
export function isReservable(ad: AdListItem, stats: StatsResponse | undefined, supports: (command: string) => boolean): boolean {
  return !!ad.id && kaStateFor(ad, stats) === 'active' && supports('reserve');
}

/** „Reservierung aufheben“ applies to an ad Kleinanzeigen lists as reserved (paused), when the bot has `activate`. */
export function isReleasable(ad: AdListItem, stats: StatsResponse | undefined, supports: (command: string) => boolean): boolean {
  return !!ad.id && kaStateFor(ad, stats) === 'paused' && supports('activate');
}

export function bulkEligibleIds(
  ads: AdListItem[],
  stats: StatsResponse | undefined,
  supports: (command: string) => boolean,
): { extendIds: string[]; reserveIds: string[]; releaseIds: string[] } {
  return {
    extendIds: ads.filter((ad) => isExtendable(ad, stats)).map((ad) => String(ad.id)),
    reserveIds: ads.filter((ad) => isReservable(ad, stats, supports)).map((ad) => String(ad.id)),
    releaseIds: ads.filter((ad) => isReleasable(ad, stats, supports)).map((ad) => String(ad.id)),
  };
}
