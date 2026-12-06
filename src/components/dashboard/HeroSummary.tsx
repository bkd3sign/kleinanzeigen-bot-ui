'use client';

import { memo, useMemo } from 'react';
import Link from 'next/link';
import type { AdListItem } from '@/types/ad';
import { Badge, PriceTag, TextLink } from '@/components/ui';
import { InfoTip } from '@/components/ads/AdForm/InfoTip';
import { statsFor } from '@/lib/ads/status';
import { onlineTile } from '@/lib/ads/online-tile';
import { adValue } from '@/lib/dashboard/category-value';
import { uncountedNote, type CountedAds } from '@/lib/dashboard/counted-ads';
import { priceDropStats } from '@/lib/dashboard/price-drop';
import { workItems } from '@/lib/dashboard/work-items';
import { formatInt } from '@/lib/format-number';
import { useAdStats } from '@/hooks/useAdStats';
import { useCountUp } from '@/hooks/useCountUp';
import { useNow } from '@/hooks/useNow';
import { useUnreadCount } from '@/hooks/useMessages';
import styles from './HeroSummary.module.scss';

interface HeroSummaryProps {
  /** Every local ad: the online tile and the hint count look at all of them. */
  ads: AdListItem[];
  /** The ads the value and the live counts are built from (active, reserved, expiring, changed). */
  counted: CountedAds;
}

interface HeroMetric {
  label: string;
  value: string;
  href?: string;
  /** Tooltip of the cell. */
  title?: string;
  /** Where the number comes from; shown behind an (i) at the top right of the cell. */
  info?: string;
}

/** Sales value card: value of the counted ads, how many need attention, and the live counts (online, favorites, messages, price reductions). */
export const HeroSummary = memo(function HeroSummary({ ads, counted }: HeroSummaryProps) {
  const { data: statsData } = useAdStats();
  const { data: messaging } = useUnreadCount();
  const now = useNow();

  const figures = useMemo(() => {
    const totalValue = counted.counted.reduce((sum, ad) => sum + adValue(ad), 0);
    // The listed prices before any automatic reduction: struck through beside the value, like a reduced ad's price
    const listedValue = counted.counted.reduce((sum, ad) => sum + (ad.price ?? 0), 0);
    let watchlist = 0;
    let synced = 0;
    for (const ad of counted.counted) {
      const st = statsFor(ad, statsData);
      if (!st) continue;
      synced += 1;
      watchlist += st.watchlist;
    }
    return { totalValue, listedValue, watchlist, synced, hints: workItems(ads, statsData).length, reductions: priceDropStats(counted.counted).active, note: uncountedNote(counted.uncounted) };
  }, [ads, counted, statsData]);
  const tile = useMemo(() => onlineTile(ads, statsData, now), [ads, statsData, now]);

  const value = useCountUp(figures.totalValue);
  const unread = messaging?.numUnreadMessages;

  const metrics: HeroMetric[] = [
    tile.count === null
      ? { label: 'Online', value: '–', title: tile.title }
      : { label: 'Online', value: formatInt(tile.count), info: tile.sub?.join(' '), href: tile.count ? '/ads?status=online' : undefined },
    { label: 'Favoriten', value: figures.synced ? formatInt(figures.watchlist) : '–' },
    { label: 'Nachrichten', value: unread === undefined ? '–' : formatInt(unread), href: '/messages' },
    { label: 'Preissenkung aktiv', value: formatInt(figures.reductions) },
  ];

  return (
    <div className={styles.hero}>
      <div className={styles.top}>
        <span className={styles.eyebrow}>Verkaufswert</span>
        {figures.hints > 0
          ? <Badge variant="warning" dot>{figures.hints === 1 ? '1 Hinweis' : `${figures.hints} Hinweise`}</Badge>
          : <Badge variant="success" dot>Alles in Ordnung</Badge>}
      </div>
      <div className={styles.main}>
        <h3 className={styles.value}>
          <PriceTag variant="hero" price={value} was={figures.listedValue > figures.totalValue ? figures.listedValue : null} localized />
        </h3>
        <p className={styles.desc}>
          Summe der aktuellen Preise von {formatInt(counted.counted.length)} {counted.counted.length === 1 ? 'aktiven oder reservierten Anzeige' : 'aktiven oder reservierten Anzeigen'}.
          {figures.note && ` ${figures.note}.`}
        </p>
      </div>
      <div className={styles.metrics}>
        {metrics.map((m) => {
          // Value at the top, label at the bottom: the four cells share one value line and one label line
          const body = (
            <>
              {m.info && <span className={styles.metricInfo}><InfoTip text={m.info} /></span>}
              <div className={styles.metricValue}>{m.value}</div>
              <div className={styles.metricLabel}>{m.label}</div>
            </>
          );
          return m.href ? (
            <Link key={m.label} href={m.href} className={`${styles.metric} ${styles.metricLink}`} title={m.title}>{body}</Link>
          ) : (
            <div key={m.label} className={styles.metric} title={m.title}>{body}</div>
          );
        })}
      </div>
      {(tile.kaOnlyNote || tile.duplicates) && (
        <div className={styles.notes}>
          {tile.kaOnlyNote && <div>{tile.kaOnlyNote}</div>}
          {tile.duplicates?.map((d) => (
            <div key={`${d.url ?? ''}${d.title}`}>
              Doppelt online: {d.title} (ältere Anzeige)
              {d.url && <> · <TextLink href={d.url} external>ansehen</TextLink></>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
