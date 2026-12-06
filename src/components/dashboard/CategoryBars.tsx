'use client';

import { memo, useMemo } from 'react';
import { Badge, FieldHint, Panel, ShowMoreList } from '@/components/ui';
import { useCategoryName, unknownCategoryTitle } from '@/hooks/useCategories';
import { categoryCounts, UNCATEGORIZED } from '@/lib/dashboard/category-value';
import type { AdListItem } from '@/types/ad';
import { BarList, type BarItem, type BarTone } from './BarList';

const TONES: readonly BarTone[] = ['green', 'purple', 'blue', 'accent'];

interface CategoryBarsProps {
  ads: AdListItem[];
}

/** Number of ads per category as bars, biggest first; each row filters the ads list by its category. */
export const CategoryBars = memo(function CategoryBars({ ads }: CategoryBarsProps) {
  const catName = useCategoryName();
  const groups = useMemo(() => categoryCounts(ads), [ads]);
  if (groups.length === 0) {
    return (
      <Panel title="Kategorien" desc="Anzahl der Anzeigen je Kategorie">
        <FieldHint>Noch keine Anzeigen.</FieldHint>
      </Panel>
    );
  }

  const max = groups[0].count;
  const items: BarItem[] = groups.map((g, i) => {
    const label = g.cat === UNCATEGORIZED ? UNCATEGORIZED : catName(g.cat);
    return {
      key: g.cat,
      label,
      value: g.count,
      share: g.count / max,
      tone: TONES[i % TONES.length],
      href: `/ads?category=${encodeURIComponent(g.cat)}`,
      title: unknownCategoryTitle(label, g.cat) ?? label,
    };
  });

  return (
    <Panel title="Kategorien" desc="Anzahl der Anzeigen je Kategorie" aside={<Badge variant="muted">{groups.length}</Badge>}>
      <ShowMoreList items={items}>
        {(shown, listId) => <BarList id={listId} items={shown} />}
      </ShowMoreList>
    </Panel>
  );
});
