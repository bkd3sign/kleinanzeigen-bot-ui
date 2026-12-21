'use client';

import { memo, useMemo } from 'react';
import { Badge, PriceTag, SampleLink as Link, SampleMessage, SampleScope, TextLink, usePanelFlush } from '@/components/ui';
import {
  adValue, formatEuro, formatInt, InfoTip, onlineTile, priceDropStats, statsSums, uncountedNote, useCountUp, useData, useNow, workItems,
  type AdListItem, type CountedAds, type CurrentStats, type MessageCountsCurrent, type WidgetSize,
} from '../sdk';
import { useSampleOf } from '../sample/ads';
import { SAMPLE, SAMPLE_UNREAD } from './sample';
import styles from './HeroSummary.module.scss';

interface HeroSummaryProps {
  /** Every local ad: the online tile and the hint count look at all of them. */
  ads: AdListItem[];
  /** The ads the value and the live counts are built from (active, reserved, expiring, changed). */
  counted: CountedAds;
  size: WidgetSize;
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

const SIZE_CLASS: Record<WidgetSize, string | undefined> = { s: styles.sizeS, m: undefined, l: styles.sizeL };
/** Classes of the parts that differ per size (m uses the base look). */
const PART_CLASS: Record<'value' | 'top' | 'main' | 'metrics' | 'metric' | 'metricValue' | 'notes', Partial<Record<WidgetSize, string>>> = {
  value: { s: styles.valueS },
  top: { l: styles.topL },
  main: { l: styles.mainL },
  metrics: { s: styles.metricsS, l: styles.metricsL },
  metric: { l: styles.metricL },
  metricValue: { l: styles.metricValueL },
  notes: { l: styles.notesL },
};

/** Sales value card: value of the counted ads, how many need attention, and the live counts (online, watchlist, messages, price reductions). */
export const HeroSummary = memo(function HeroSummary({ ads: storedAds, counted: storedCounted, size }: HeroSummaryProps) {
  const { data: storedStats } = useData<CurrentStats>('ad-stats', 'current');
  const { data: messageCounts } = useData<MessageCountsCurrent | null>('messages-counts', 'current');
  const now = useNow();
  const flush = usePanelFlush();
  // Without any ad (and no unread message) the figures below the title are drawn from the sample account. The card builds its
  // own body instead of using SamplePreview: its parts sit in the hero's own grid, so only their look (mixin) and the
  // accessibility attributes are shared.
  const { data: sample, panel } = useSampleOf(SAMPLE, { ads: storedAds, unread: messageCounts?.unread }, []);
  const ads = sample?.ads ?? storedAds;
  const counted = sample?.counted ?? storedCounted;
  const statsData = sample?.stats ?? storedStats;
  const faint = sample ? { 'aria-hidden': true, inert: true } : undefined;

  const figures = useMemo(() => {
    const totalValue = counted.counted.reduce((sum, ad) => sum + adValue(ad), 0);
    // The listed prices before any automatic reduction: struck through beside the value, like a reduced ad's price
    const listedValue = counted.counted.reduce((sum, ad) => sum + (ad.price ?? 0), 0);
    const { watchlist, synced } = statsSums(counted.counted, statsData);
    return { totalValue, listedValue, watchlist, synced, hints: workItems(ads, statsData).length, reductions: priceDropStats(counted.counted).active, note: uncountedNote(counted.uncounted) };
  }, [ads, counted, statsData]);
  const tile = useMemo(() => onlineTile(ads, statsData, now), [ads, statsData, now]);

  const value = useCountUp(figures.totalValue);
  const unread = sample ? SAMPLE_UNREAD : messageCounts?.unread;

  const metrics: HeroMetric[] = [
    tile.count === null
      ? { label: 'Online', value: '–', title: tile.title }
      : { label: 'Online', value: formatInt(tile.count), info: tile.sub?.join(' '), href: tile.count ? '/ads?status=online' : undefined },
    { label: 'Merkliste', value: figures.synced ? formatInt(figures.watchlist) : '–' },
    { label: 'Nachrichten', value: unread === undefined ? '–' : formatInt(unread), href: '/messages' },
    { label: 'Preissenkung aktiv', value: formatInt(figures.reductions) },
  ];

  // The narrow cell keeps the two figures that lead somewhere.
  const shownMetrics = size === 's' ? metrics.filter((m) => m.label === 'Online' || m.label === 'Nachrichten') : metrics;
  const description = `Summe der aktuellen Preise von ${formatInt(counted.counted.length)} ${counted.counted.length === 1 ? 'aktiven oder reservierten Anzeige' : 'aktiven oder reservierten Anzeigen'}.`;
  const listed = figures.listedValue > figures.totalValue ? figures.listedValue : null;
  // Only the middle size shows the struck price beside the value; the narrow and the large cell give the listed price its own line.
  const part = (name: keyof typeof PART_CLASS, base: string) => [base, PART_CLASS[name][size]].filter(Boolean).join(' ');
  const valueHeading = (
    <h3 className={part('value', styles.value)}>
      <PriceTag variant="hero" price={value} was={size === 'm' ? listed : null} localized />
    </h3>
  );
  return (
    <SampleScope active={!!sample}>
    <div className={[styles.hero, SIZE_CLASS[size], flush && styles.flush].filter(Boolean).join(' ')} data-size={size} data-sample={sample ? '' : undefined}>
      {!flush && (
        <div className={part('top', styles.top)}>
          <span className={styles.eyebrow}>Verkaufswert</span>
          {sample
            ? null
            : figures.hints > 0
              ? <Badge variant="warning" dot>{figures.hints === 1 ? '1 Hinweis' : `${figures.hints} Hinweise`}</Badge>
              : <Badge variant="success" dot>Alles in Ordnung</Badge>}
        </div>
      )}
      <div className={part('main', styles.main)} {...faint}>
        {size === 's' ? (
          <>
            <div className={styles.valueLine}>
              {valueHeading}
            </div>
            {listed !== null && (
              <p className={styles.listedLine}>statt <span className={styles.listedPrice}>{formatEuro(listed)}</span> vor Senkungen</p>
            )}
          </>
        ) : valueHeading}
        <p className={styles.desc}>
          {description}
          {figures.note && ` ${figures.note}.`}
        </p>
        {size === 'l' && (
          <div className={styles.extra}>
            {listed !== null && <div>Listenpreis vor Senkungen: {formatEuro(listed)}</div>}
            {counted.counted.length > 0 && <div>Ø Preis je Anzeige: {formatEuro(figures.totalValue / counted.counted.length)}</div>}
          </div>
        )}
      </div>
      <div className={part('metrics', styles.metrics)} {...faint}>
        {shownMetrics.map((m) => {
          // Value at the top, label at the bottom: the four cells share one value line and one label line
          const body = (
            <>
              <div className={part('metricValue', styles.metricValue)}>{m.value}</div>
              <div className={styles.metricLabel}>{m.label}</div>
            </>
          );
          const metricClass = part('metric', styles.metric);
          // The (i) sits beside the cell, never inside its link, at the cell's top right corner.
          return (
            <div key={m.label} className={styles.metricCell}>
              {m.href ? (
                <Link href={m.href} className={`${metricClass} ${styles.metricLink}`} title={m.title}>{body}</Link>
              ) : (
                <div className={metricClass} title={m.title}>{body}</div>
              )}
              {m.info && <span className={styles.metricInfo}><InfoTip text={m.info} label={`Hinweis zu ${m.label}`} /></span>}
            </div>
          );
        })}
      </div>
      {(tile.kaOnlyNote || tile.duplicates) && (
        <div className={part('notes', styles.notes)} {...faint}>
          {tile.kaOnlyNote && <div>{tile.kaOnlyNote}</div>}
          {tile.duplicates?.map((d) => (
            <div key={`${d.url ?? ''}${d.title}`}>
              Doppelt online: {d.title} (ältere Anzeige)
              {d.url && <> · <TextLink href={d.url} external>ansehen</TextLink></>}
            </div>
          ))}
        </div>
      )}
      {panel && <SampleMessage title={panel.title} message={panel.message} />}
    </div>
    </SampleScope>
  );
});
