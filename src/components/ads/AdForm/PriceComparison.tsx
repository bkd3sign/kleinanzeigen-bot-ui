'use client';

import { useState } from 'react';
import { Button, Chip, ChipRow, ShowMoreList } from '@/components/ui';
import { formatEuro } from '@/lib/format-number';
import { formatStand } from '@/lib/stats/sync-labels';
import type { PriceComparisonState } from '@/hooks/usePriceComparison';
import {
  PRICE_TABS, VISIBLE_OFFERS, chartBars, markerPercent, offersOfTab, rangeLine,
} from '@/lib/ads/price-comparison';
import type { PriceComparison as Comparison, PriceTab } from '@/types/price-comparison';
import type { PriceSuggestion } from '@/types/stats';
import { Section } from '@/components/ui';
import styles from './PriceComparison.module.scss';

const TITLE = 'Preisvergleich bei Kleinanzeigen';
// Right of this share the marker label would leave the box, so it sits left of the marker.
const LABEL_FLIP_PERCENT = 60;

interface PriceComparisonProps {
  state: PriceComparisonState;
  /** Display path of the chosen category (subtitle). */
  categoryLabel: string | null;
  /** The recommendation stored with the online ad by the background fetch. */
  stored?: PriceSuggestion;
  onApply: (comparison: Pick<Comparison, 'recommendedPrice'>) => void;
}

function StoredSuggestion({ stored, categoryLabel, onApply }: Pick<PriceComparisonProps, 'categoryLabel' | 'onApply'> & { stored: PriceSuggestion }) {
  return (
    <Section variant="form" title={TITLE} desc={<span className={styles.oneLine}>{stored.offers} Angebote{categoryLabel ? ` · ${categoryLabel}` : ''}</span>} defaultCollapsed compact>
      <div className={styles.content}>
        <div className={styles.rangeLine}>
          Typische Preise <b className={styles.rangeValue}>{formatEuro(stored.min)} – {formatEuro(stored.max)}</b>
        </div>
        <Button type="button" variant="primary" size="sm" className={styles.apply} onClick={() => onApply({ recommendedPrice: stored.recommended })}>
          {formatEuro(stored.recommended)} übernehmen
        </Button>
        <div className={styles.source}>Daten: Kleinanzeigen · {formatStand(stored.fetched_at)}</div>
      </div>
    </Section>
  );
}

// Kleinanzeigen's „Preisvergleich aktiver Angebote“ under the price field as a compact form section, collapsed
// every time the form opens. Shown once the live comparison arrived with data; until then, and for every failure
// (not logged in, refused, unreachable, no data), the stored recommendation of an online ad, else nothing.
export function PriceComparison({ state, categoryLabel, stored, onApply }: PriceComparisonProps) {
  const [tab, setTab] = useState<PriceTab>('all');

  const c = state.kind === 'done' && state.result.status === 'ok' ? state.result.comparison : null;
  // Until the live comparison has data (or when it fails) the stored recommendation stands in for it.
  if (!c) return stored ? <StoredSuggestion stored={stored} categoryLabel={categoryLabel} onApply={onApply} /> : null;

  const offers = offersOfTab(c, tab);
  const line = rangeLine(c, tab);
  const bars = chartBars(c, tab);
  const marker = markerPercent(c);

  return (
    <Section variant="form" title={TITLE} desc={<span className={styles.oneLine}>{c.offers.length} Angebote{categoryLabel ? ` · ${categoryLabel}` : ''}</span>} defaultCollapsed compact>
      <div className={styles.content}>
        <ChipRow role="tablist">
          {PRICE_TABS.map((t) => (
            <Chip
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              aria-pressed={undefined}
              active={tab === t.id}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </Chip>
          ))}
        </ChipRow>
        <div className={styles.chartWrap}>
          <div className={styles.marker} style={{ '--marker-left': `${marker}%` } as React.CSSProperties}>
            <span className={`${styles.markerLabel}${marker > LABEL_FLIP_PERCENT ? ` ${styles.markerLabelLeft}` : ''}`}>
              {formatEuro(c.recommendedPrice)} (Empfohlener Preis)
            </span>
          </div>
          <div className={styles.chart}>
            {bars.map((b, i) => (
              <div
                key={i}
                className={`${styles.bar}${b.highlighted ? ` ${styles.barHighlighted}` : ''}`}
                style={{ '--bar-height': `${Math.round(b.share * 100)}%` } as React.CSSProperties}
                title={b.title}
              />
            ))}
          </div>
          <div className={styles.axis}>
            <span>{formatEuro(c.buckets[0].price)}</span>
            <span>{formatEuro(c.buckets[c.buckets.length - 1].price)}</span>
          </div>
        </div>
        <div className={styles.rangeLine}>
          {line.text}{line.range && <> <b className={styles.rangeValue}>{line.range}</b></>}
        </div>
        {offers.length > 0 && (
          <ShowMoreList items={offers} initial={VISIBLE_OFFERS}>
            {(shown, listId) => (
              <div id={listId} className={styles.offers}>
                {shown.map((o, i) => (
                  <div key={i} className={styles.offer}>
                    <div>
                      <div className={styles.offerTitle}>{o.title}</div>
                      <div className={styles.offerMeta}>{[o.city, o.date, o.condition].filter(Boolean).join(' · ')}</div>
                    </div>
                    <div className={styles.offerPrice}>{formatEuro(o.price)}</div>
                  </div>
                ))}
              </div>
            )}
          </ShowMoreList>
        )}
        <Button type="button" variant="primary" size="sm" className={styles.apply} onClick={() => onApply(c)}>
          {formatEuro(c.recommendedPrice)} übernehmen
        </Button>
        <div className={styles.source}>Daten: Kleinanzeigen, Stand beim Öffnen · ohne Links und Bilder</div>
      </div>
    </Section>
  );
}
