'use client';

import { memo, useMemo } from 'react';
import { BarList, FieldHint, Panel, ShowMoreList, type BarItem } from '@/components/ui';
import { adEditHref, formatInt, statsFor, useAdStats, type AdListItem, type WidgetSize } from '../sdk';

interface TopAdsProps {
  ads: AdListItem[];
  size: WidgetSize;
}

const countOf = (n: number, one: string, many: string) => `${formatInt(n)} ${n === 1 ? one : many}`;

/** Rows shown per size: s and m fold the rest behind the show-more button, l lists a fixed top 10 in two columns. */
const ROWS: Record<WidgetSize, number> = { s: 3, m: 5, l: 10 };

/** The ads with the most views on Kleinanzeigen, biggest first; a row opens the ad. */
export const TopAds = memo(function TopAds({ ads, size }: TopAdsProps) {
  const { data: statsData } = useAdStats();

  const items = useMemo<BarItem[]>(() => {
    const ranked = ads
      .map((ad) => {
        const stats = statsFor(ad, statsData);
        return { ad, views: stats?.views ?? 0, watchlist: stats?.watchlist ?? 0, replies: stats?.replies ?? 0 };
      })
      .filter((r) => r.views > 0)
      .sort((a, b) => b.views - a.views);
    const max = ranked[0]?.views ?? 1;
    return ranked.map(({ ad, views, watchlist, replies }) => {
      const meta = `${formatInt(watchlist)}× gemerkt · ${countOf(replies, 'Anfrage', 'Anfragen')}`;
      const title = ad.title || undefined;
      return {
        key: ad.file,
        label: ad.title || 'Ohne Titel',
        value: `${formatInt(views)} Aufrufe`,
        share: views / max,
        tone: 'accent' as const,
        href: adEditHref(ad.file),
        // Watchlist count and requests stay in the tooltip; the rows show title, views and the bar
        title: `${title ?? 'Ohne Titel'}: ${meta}`,
      };
    });
  }, [ads, statsData]);

  return (
    <Panel title="Top Anzeigen" desc="Nach Aufrufen auf Kleinanzeigen">
      {items.length === 0 ? <FieldHint>Noch keine Aufrufe auf Kleinanzeigen.</FieldHint> : size === 'l' ? (
        <BarList items={items.slice(0, ROWS.l)} columns={2} />
      ) : (
        <ShowMoreList items={items} initial={ROWS[size]}>
          {(shown, listId) => <BarList id={listId} items={shown} compact={size === 's'} />}
        </ShowMoreList>
      )}
    </Panel>
  );
});
