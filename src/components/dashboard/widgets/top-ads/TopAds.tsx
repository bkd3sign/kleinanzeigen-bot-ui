'use client';

import { memo, useMemo } from 'react';
import { BarList, Badge, Panel, ShowMoreList, type BarItem } from '@/components/ui';
import { adEditHref, formatInt, statsFor, useData, type AdChainRow, type AdListItem, type CurrentStats, type WidgetSize } from '../sdk';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';

interface TopAdsProps {
  ads: AdListItem[];
  size: WidgetSize;
}

const countOf = (n: number, one: string, many: string) => `${formatInt(n)} ${n === 1 ? one : many}`;

/** Rows shown per size: s and m fold the rest behind the show-more button, l lists a fixed top 10 in two columns. */
const ROWS: Record<WidgetSize, number> = { s: 3, m: 5, l: 10 };

/** The ads with the most views on Kleinanzeigen, biggest first; a row opens the ad. */
export const TopAds = memo(function TopAds({ ads: storedAds, size }: TopAdsProps) {
  const { data: storedStats, isLoading: statsLoading, isError: statsError } = useData<CurrentStats>('ad-stats', 'current');
  const { data: storedChains, isLoading: chainsLoading, isError: chainsError } = useData<AdChainRow[]>('ad-stats', 'chains');
  const stored = useMemo(() => ranked(storedAds, storedStats, storedChains), [storedAds, storedStats, storedChains]);
  // No ad with views yet: the card draws the sample account
  const { data: sample, panel } = useSampleOf(SAMPLE, stored.length, [{ isLoading: statsLoading, isError: statsError }, { isLoading: chainsLoading, isError: chainsError }]);
  const items = useMemo(() => (sample ? ranked(sample.ads, sample.stats, sample.chains) : stored), [sample, stored]);

  return (
    <Panel title="Top Anzeigen" desc="Nach Aufrufen auf Kleinanzeigen" sample={panel}>
      {size === 'l' ? (
        <BarList items={items.slice(0, ROWS.l)} columns={2} />
      ) : (
        <ShowMoreList items={items} initial={ROWS[size]}>
          {(shown, listId) => <BarList id={listId} items={shown} compact={size === 's'} />}
        </ShowMoreList>
      )}
    </Panel>
  );
});

/** The ads and gone chains with views, as bars scaled to the most viewed one. */
function ranked(ads: readonly AdListItem[], statsData: CurrentStats | undefined, chains: readonly AdChainRow[] | undefined): BarItem[] {
  // An ad that is gone for good is listed from its chain (by id, never by title); its local file does not compete with it.
  const gone = (chains ?? []).filter((c) => c.deleted && c.views > 0);
  const goneIds = new Set((chains ?? []).filter((c) => c.deleted).flatMap((c) => c.ids));
  const rows = [
    ...ads
      .filter((ad) => ad.id == null || !goneIds.has(String(ad.id)))
      .map((ad) => {
        const stats = statsFor(ad, statsData);
        return { ad, chain: null, views: stats?.views ?? 0, watchlist: stats?.watchlist ?? 0, replies: stats?.replies ?? 0 };
      }),
    ...gone.map((chain) => ({ ad: null, chain, views: chain.views, watchlist: chain.watchlist, replies: chain.replies })),
  ]
    .filter((r) => r.views > 0)
    .sort((a, b) => b.views - a.views);
  const max = rows[0]?.views ?? 1;
  return rows.map(({ ad, chain, views, watchlist, replies }): BarItem => {
    const meta = `${formatInt(watchlist)}× gemerkt · ${countOf(replies, 'Anfrage', 'Anfragen')}`;
    if (!ad) {
      // Gone ad: last title, muted, no link; the figures sit under the title so they show on a phone too
      return {
        key: `gone:${chain.id}`,
        label: chain.title || 'Ohne Titel',
        value: `${formatInt(views)} Aufrufe`,
        share: views / max,
        tone: 'muted',
        muted: true,
        meta: <><Badge variant="muted" compact>Gelöscht</Badge> {meta}</>,
      };
    }
    const title = ad.title || undefined;
    return {
      key: ad.file,
      label: ad.title || 'Ohne Titel',
      value: `${formatInt(views)} Aufrufe`,
      share: views / max,
      tone: 'accent',
      href: adEditHref(ad.file),
      // Watchlist count and requests stay in the tooltip; the rows show title, views and the bar
      title: `${title ?? 'Ohne Titel'}: ${meta}`,
    };
  });
}
