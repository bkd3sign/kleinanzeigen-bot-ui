'use client';

import { memo, useMemo } from 'react';
import type { AdListItem } from '@/types/ad';
import { FieldHint, Panel } from '@/components/ui';
import { statsFor } from '@/lib/ads/status';
import { useAdStats } from '@/hooks/useAdStats';
import { formatInt } from '@/lib/format-number';
import { BarList, type BarItem } from './BarList';

interface ConversionBarsProps {
  ads: AdListItem[];
}

/** Views → favorites → inquiries over all synced ads, the bars scaled to the views. */
export const ConversionBars = memo(function ConversionBars({ ads }: ConversionBarsProps) {
  const { data: statsData } = useAdStats();

  const sums = useMemo(() => {
    let views = 0;
    let watchlist = 0;
    let replies = 0;
    let synced = 0;
    for (const ad of ads) {
      const st = statsFor(ad, statsData);
      if (!st) continue;
      synced += 1;
      views += st.views;
      watchlist += st.watchlist;
      replies += st.replies;
    }
    return { views, watchlist, replies, synced };
  }, [ads, statsData]);

  // Without synced numbers the panel shows a hint, so the dashboard grid keeps its shape before the first sync
  if (sums.synced === 0) {
    return (
      <Panel title="Conversion" desc="Von der Ansicht zur Anfrage">
        <FieldHint>Noch keine Zahlen – sie entstehen mit dem ersten Abgleich mit Kleinanzeigen.</FieldHint>
      </Panel>
    );
  }

  const share = (n: number) => (sums.views > 0 ? n / sums.views : 0);
  const items: BarItem[] = [
    { key: 'views', label: 'Aufrufe', value: formatInt(sums.views), share: 1, tone: 'accent' },
    { key: 'watchlist', label: 'Favoriten', value: formatInt(sums.watchlist), share: share(sums.watchlist), tone: 'purple' },
    { key: 'replies', label: 'Anfragen', value: formatInt(sums.replies), share: share(sums.replies), tone: 'green' },
  ];

  return (
    <Panel
      title="Conversion"
      desc="Von der Ansicht zur Anfrage"
      footer={<span>Summe über {sums.synced} {sums.synced === 1 ? 'Anzeige' : 'Anzeigen'} bei Kleinanzeigen</span>}
    >
      <BarList items={items} />
    </Panel>
  );
});
