import { isOnlineOnKA } from '@/lib/ads/status';
import { formatStand, NO_SYNC_LABEL } from '@/lib/stats/sync-labels';
import type { AdListItem } from '@/types/ad';
import type { StatsResponse } from '@/types/stats';

export interface DuplicateOnline {
  title: string;
  /** Link to the older ad on Kleinanzeigen; null when the sync did not store one. */
  url: string | null;
}

export interface OnlineTile {
  /** Ads that are online on Kleinanzeigen; null while the number is unknown. */
  count: number | null;
  /** „laut Kleinanzeigen,“ + „Stand: vor 12 Min“ — two parts so a narrow tile wraps between them. */
  sub?: [string, string];
  /** „davon 2 nur auf Kleinanzeigen“: online ads without a local ad file; absent when there are none. */
  kaOnlyNote?: string;
  /** Online ads without a local file whose title equals an online local ad's title (the older copy of a republished ad). */
  duplicates?: DuplicateOnline[];
  /** Tooltip explaining why there is no number. */
  title?: string;
}

const titleKey = (title: string | undefined): string => (title ?? '').trim().toLowerCase();

/**
 * The dashboard tile „Online“: Kleinanzeigen's own online list — the local ads the `/ads?status=online` list shows (isOnlineOnKA) plus
 * online ads without a local file — and no number at all as long as Kleinanzeigen was never asked, since a local id count would also
 * include expired, deleted and orphaned ads.
 */
export function onlineTile(ads: AdListItem[], statsData: StatsResponse | undefined, now: number = Date.now()): OnlineTile {
  if (!statsData) return { count: null };
  if (!statsData.last_updated) return { count: null, title: NO_SYNC_LABEL };
  const localIds = new Set(ads.flatMap((a) => (a.id ? [String(a.id)] : [])));
  // Only local ads that are online themselves: a draft or an expired copy is not „the other live copy“.
  const localTitles = new Set(ads.filter((a) => isOnlineOnKA(a, statsData)).map((a) => titleKey(a.title)).filter(Boolean));
  const kaOnly = Object.entries(statsData.ads).filter(([id]) => !localIds.has(id) && isOnlineOnKA({ id: Number(id) } as AdListItem, statsData));
  const duplicates = kaOnly
    .filter(([, e]) => localTitles.has(titleKey(e.title)))
    .map(([, e]): DuplicateOnline => ({ title: (e.title ?? '').trim(), url: e.url ?? null }));
  return {
    count: ads.filter((a) => isOnlineOnKA(a, statsData)).length + kaOnly.length,
    sub: ['laut Kleinanzeigen,', formatStand(statsData.last_updated, now)],
    ...(kaOnly.length > 0 ? { kaOnlyNote: `davon ${kaOnly.length} nur auf Kleinanzeigen` } : {}),
    ...(duplicates.length > 0 ? { duplicates } : {}),
  };
}
