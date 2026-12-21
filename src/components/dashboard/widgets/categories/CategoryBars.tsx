'use client';

import { memo, useMemo } from 'react';
import { Badge, BarList, Panel, ShowMoreList, type BarItem, type BarTone } from '@/components/ui';
import { categoryCounts, formatEuro, formatPercent1, UNCATEGORIZED, unknownCategoryTitle, useCategoryName, type AdListItem, type WidgetSize } from '../sdk';
import { useSampleOf } from '../sample/ads';
import { SAMPLE } from './sample';

const TONES: readonly BarTone[] = ['green', 'purple', 'blue', 'accent'];

interface CategoryBarsProps {
  ads: AdListItem[];
  size: WidgetSize;
}

/** Rows shown per size: s and m fold the rest behind the show-more button, l lists 12 rows in two columns (the 12th sums the rest). */
const ROWS: Record<WidgetSize, number> = { s: 3, m: 5, l: 12 };

/** Number of ads per category as bars, biggest first; each row filters the ads list by its category. */
export const CategoryBars = memo(function CategoryBars({ ads, size }: CategoryBarsProps) {
  const catName = useCategoryName();
  const { data: sample, panel } = useSampleOf(SAMPLE, ads, []);
  const groups = useMemo(() => categoryCounts(sample ? sample.ads : ads), [sample, ads]);

  const max = groups[0].count;
  const total = groups.reduce((sum, g) => sum + g.count, 0);
  const items: BarItem[] = groups.map((g, i) => {
    const label = g.cat === UNCATEGORIZED ? UNCATEGORIZED : catName(g.cat);
    return {
      key: g.cat,
      label,
      value: size === 's' ? g.count : `${g.count} · ${formatPercent1((g.count / total) * 100)}`,
      meta: size === 'l' ? `Wert: ${formatEuro(g.value)}` : undefined,
      share: g.count / max,
      tone: TONES[i % TONES.length],
      href: `/ads?category=${encodeURIComponent(g.cat)}`,
      title: unknownCategoryTitle(label, g.cat) ?? label,
    };
  });
  // At l the 12th row sums the categories beyond the list
  let listed = items;
  if (size === 'l' && groups.length > ROWS.l) {
    const rest = groups.slice(ROWS.l - 1);
    const count = rest.reduce((sum, g) => sum + g.count, 0);
    const value = rest.reduce((sum, g) => sum + g.value, 0);
    listed = [
      ...items.slice(0, ROWS.l - 1),
      {
        key: '__rest',
        label: `Weitere (${rest.length})`,
        value: `${count} · ${formatPercent1((count / total) * 100)}`,
        meta: `Wert: ${formatEuro(value)}`,
        share: count / max,
        tone: TONES[(ROWS.l - 1) % TONES.length],
        title: rest.map((g) => `${g.cat === UNCATEGORIZED ? UNCATEGORIZED : catName(g.cat)}: ${g.count}`).join('\n'),
      },
    ];
  }

  return (
    <Panel
      title="Kategorien"
      desc="Anzahl der Anzeigen je Kategorie"
      aside={sample ? undefined : <Badge variant="muted">{groups.length}</Badge>}
      sample={panel}
    >
      {size === 'l' ? (
        <BarList items={listed} columns={2} />
      ) : (
        <ShowMoreList items={items} initial={ROWS[size]}>
          {(shown, listId) => <BarList id={listId} items={shown} compact={size === 's'} />}
        </ShowMoreList>
      )}
    </Panel>
  );
});
