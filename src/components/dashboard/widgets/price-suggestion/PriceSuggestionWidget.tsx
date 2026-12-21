'use client';

import { memo, useMemo } from 'react';
import { BarList, Panel, ShowMoreList, type BarItem } from '@/components/ui';
import {
  adEditHref, formatEuro, formatSignedPercent, formatStand, isAboveSuggestion, oldestFetchedAt, priceGapRows, useData,
  type AdListItem, type PriceSuggestion, type WidgetSize,
} from '../sdk';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';

interface PriceSuggestionProps {
  ads: AdListItem[];
  size: WidgetSize;
}

/** Rows shown per size: s folds after three, m after five, l lists every ad. */
const ROWS: Partial<Record<WidgetSize, number>> = { s: 3, m: 5 };
/** The bar is full at this gap (percent above the recommendation). */
const FULL_BAR_AT = 30;

const aboveText = (n: number) => (n === 1 ? '1 Anzeige liegt mehr als 10 % darüber' : `${n === 0 ? 'Keine' : n} Anzeigen liegen mehr als 10 % darüber`);

const TITLE = 'Preis gegenüber Kleinanzeigen-Vorschlag';

/** Price of every ad against Kleinanzeigen's stored recommendation, the ones furthest above it first. */
export const PriceSuggestionWidget = memo(function PriceSuggestionWidget({ ads, size }: PriceSuggestionProps) {
  const { data: suggestions, isLoading, isError } = useData<Record<string, PriceSuggestion>>('price-suggestions', 'latest');
  const stored = useMemo(() => priceGapRows(ads, suggestions), [ads, suggestions]);
  const { data: sample, panel } = useSampleOf(SAMPLE, stored.length, [{ isLoading, isError }]);
  const rows = useMemo(() => (sample ? priceGapRows(sample.ads, sample.suggestions) : stored), [sample, stored]);
  const above = rows.filter((r) => isAboveSuggestion(r.gap)).length;
  const stand = useMemo(() => formatStand(oldestFetchedAt(rows)), [rows]);

  // Every row: the gap with Kleinanzeigen's price in brackets; L also names both prices and the typical range below
  const items = useMemo<BarItem[]>(() => rows.map(({ ad, price, suggestion, gap, tone }) => {
    const prices = `${formatEuro(price)} · Kleinanzeigen empfiehlt ${formatEuro(suggestion.recommended)}`;
    const range = `typisch ${formatEuro(suggestion.min)} – ${formatEuro(suggestion.max)}`;
    return {
      key: ad.file,
      label: ad.title || 'Ohne Titel',
      value: `${formatSignedPercent(gap)} (${formatEuro(suggestion.recommended)})`,
      share: Math.max(gap, 0) / FULL_BAR_AT,
      tone,
      href: adEditHref(ad.file),
      title: `${ad.title || 'Ohne Titel'}: ${prices} (${range})`,
      meta: size === 'l' ? `${prices} · ${range}` : undefined,
    };
  }), [rows, size]);

  return (
    <Panel
      title={TITLE}
      desc={panel ? 'Preis jeder Anzeige gegenüber dem Vorschlag von Kleinanzeigen' : aboveText(above)}
      footer={stand}
      sample={panel}
    >
      {size === 'l' ? (
        <BarList items={items} columns={2} />
      ) : (
        <ShowMoreList items={items} initial={ROWS[size] ?? 5}>
          {(shown, listId) => <BarList id={listId} items={shown} columns={size === 'm' ? 2 : 1} compact={size === 's'} />}
        </ShowMoreList>
      )}
    </Panel>
  );
});
