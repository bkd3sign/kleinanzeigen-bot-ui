'use client';

import { memo, useMemo } from 'react';
import { BarList, FieldHint, Panel, ShowMoreList, type BarItem } from '@/components/ui';
import {
  adEditHref, formatEuro, formatSignedPercent, formatStand, isAboveSuggestion, oldestFetchedAt, priceGapRows, useAdStats,
  type AdListItem, type WidgetSize,
} from '../sdk';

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
  const { data: statsData } = useAdStats();
  const rows = useMemo(() => priceGapRows(ads, statsData), [ads, statsData]);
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

  if (rows.length === 0) {
    return (
      <Panel title={TITLE}>
        <FieldHint>Noch kein Vergleich – kommt mit dem nächsten Abgleich.</FieldHint>
      </Panel>
    );
  }

  return (
    <Panel title={TITLE} desc={aboveText(above)} footer={stand}>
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
