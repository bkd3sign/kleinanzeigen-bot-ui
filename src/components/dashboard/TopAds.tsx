'use client';

import { memo, useMemo } from 'react';
import type { AdListItem } from '@/types/ad';
import { FieldHint, Panel, ShowMoreList } from '@/components/ui';
import { statsFor } from '@/lib/ads/status';
import { adEditHref } from '@/lib/ads/links';
import { formatInt } from '@/lib/format-number';
import { useAdStats } from '@/hooks/useAdStats';
import { BarList, type BarItem } from './BarList';

interface TopAdsProps {
  ads: AdListItem[];
}

/** The ads with the most views on Kleinanzeigen, biggest first; a row opens the ad. */
export const TopAds = memo(function TopAds({ ads }: TopAdsProps) {
  const { data: statsData } = useAdStats();

  const items = useMemo<BarItem[]>(() => {
    const ranked = ads
      .map((ad) => ({ ad, views: statsFor(ad, statsData)?.views ?? 0 }))
      .filter((r) => r.views > 0)
      .sort((a, b) => b.views - a.views);
    const max = ranked[0]?.views ?? 1;
    return ranked.map(({ ad, views }) => ({
      key: ad.file,
      label: ad.title || 'Ohne Titel',
      value: `${formatInt(views)} Aufrufe`,
      share: views / max,
      tone: 'accent',
      href: adEditHref(ad.file),
      title: ad.title || undefined,
    }));
  }, [ads, statsData]);

  return (
    <Panel title="Top Anzeigen" desc="Nach Aufrufen auf Kleinanzeigen">
      {items.length === 0 ? <FieldHint>Noch keine Aufrufe auf Kleinanzeigen.</FieldHint> : (
        <ShowMoreList items={items}>
          {(shown, listId) => <BarList id={listId} items={shown} />}
        </ShowMoreList>
      )}
    </Panel>
  );
});
