'use client';

import { memo, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChoiceItem, ChoiceList, FieldHint, Panel, TreemapTile } from '@/components/ui';
import { useCategoryName, unknownCategoryTitle } from '@/hooks/useCategories';
import { categoryValues, percentOf, UNCATEGORIZED } from '@/lib/dashboard/category-value';
import { formatEuro } from '@/lib/format-number';
import type { AdListItem } from '@/types/ad';
import styles from './CategoryTreemap.module.scss';

/** Tiles besides the lead tile (two rows of two); with more categories the last one sums the rest as a "more" tile. */
const MAX_SIDE_TILES = 4;
const TILES_PER_ROW = 2;

interface CategoryTreemapProps {
  ads: AdListItem[];
}

interface Tile {
  key: string;
  /** Category id for the link; null for the summed "more" tile. */
  cat: string | null;
  label: string;
  title: string;
  count: number;
  value: number;
}

/** Categories as a treemap by bound value (sum of the current prices): the biggest one in focus, the rest around it. */
export const CategoryTreemap = memo(function CategoryTreemap({ ads }: CategoryTreemapProps) {
  const router = useRouter();
  // The "more" tile unfolds the small categories as a clickable list (each one filters /ads like the tiles)
  const [restOpen, setRestOpen] = useState(false);
  const catName = useCategoryName();
  const labelOf = (cat: string) => (cat === UNCATEGORIZED ? UNCATEGORIZED : catName(cat));

  const groups = useMemo(() => categoryValues(ads), [ads]);
  if (groups.length === 0) {
    return (
      <Panel title="Kategorien nach Wert" desc="Wo dein Geld gebunden ist: Summe der aktuellen Preise">
        <FieldHint>Noch keine Anzeigen.</FieldHint>
      </Panel>
    );
  }

  const total = groups.reduce((sum, g) => sum + g.value, 0);

  const named: Tile[] = groups.map((g) => ({
    key: g.cat,
    cat: g.cat,
    label: labelOf(g.cat),
    // The tile shows "count · value"; the tooltip says what the count is
    title: `${unknownCategoryTitle(labelOf(g.cat), g.cat) ?? labelOf(g.cat)}: ${g.count} ${g.count === 1 ? 'Anzeige' : 'Anzeigen'}, ${formatEuro(g.value)}`,
    count: g.count,
    value: g.value,
  }));
  const [lead, ...others] = named;
  const fits = others.length <= MAX_SIDE_TILES;
  const side = others.slice(0, fits ? MAX_SIDE_TILES : MAX_SIDE_TILES - 1);
  const rest = others.slice(side.length);
  if (rest.length > 0) {
    side.push({
      key: '__rest',
      cat: null,
      label: `Weitere (${rest.length})`,
      title: rest.map((t) => `${t.label}: ${formatEuro(t.value)}`).join('\n'),
      count: rest.reduce((s, t) => s + t.count, 0),
      value: rest.reduce((s, t) => s + t.value, 0),
    });
  }

  const rows: Tile[][] = [];
  for (let i = 0; i < side.length; i += TILES_PER_ROW) rows.push(side.slice(i, i + TILES_PER_ROW));

  const open = (tile: Tile) => {
    if (tile.cat) router.push(`/ads?category=${encodeURIComponent(tile.cat)}`);
    else setRestOpen((v) => !v);
  };

  // Only the lead tile scales with its value; the side tiles share their column equally, so a tiny category stays readable
  const renderTile = (tile: Tile, tone: 'lead' | 'accent' | 'dark', big: boolean) => (
    <TreemapTile
      key={tile.key}
      tone={tone}
      big={big}
      title={tile.title}
      aria-expanded={tile.cat ? undefined : restOpen}
      onClick={() => open(tile)}
      label={tile.label}
      foot={<>{tile.count} · {formatEuro(tile.value)}</>}
    />
  );

  return (
    <Panel
      title="Kategorien nach Wert"
      desc="Wo dein Geld gebunden ist: Summe der aktuellen Preise"
      footer={
        <>
          <span>{lead.label} bindet {percentOf(lead.value, total)} % des Gesamtwerts</span>
          <strong className={styles.total}>Gesamt: {formatEuro(total)}</strong>
        </>
      }
    >
      <div className={styles.treemap}>
        <div className={styles.leadCol}>
          {renderTile(lead, 'lead', true)}
        </div>
        {rows.length > 0 && (
          <div className={styles.sideCol}>
            {rows.map((row, r) => (
              <div key={row[0].key} className={styles.sideRow}>
                {row.map((tile, i) => renderTile(tile, (r + i) % 2 === 0 ? 'accent' : 'dark', false))}
              </div>
            ))}
          </div>
        )}
      </div>
      {restOpen && rest.length > 0 && (
        <div className={styles.restList}>
          <ChoiceList>
            {rest.map((t) => (
              <ChoiceItem key={t.key} title={t.label} trailing={formatEuro(t.value)} onClick={() => open(t)} />
            ))}
          </ChoiceList>
        </div>
      )}
    </Panel>
  );
});
