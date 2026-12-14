'use client';

import { memo, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BarList, ChoiceItem, ChoiceList, FieldHint, Panel, TreemapTile, type BarItem } from '@/components/ui';
import { categoryValues, formatEuro, percentOf, UNCATEGORIZED, unknownCategoryTitle, useCategoryName, type AdListItem, type WidgetSize } from '../sdk';
import styles from './CategoryTreemap.module.scss';

/** Tiles besides the lead tile per size; with more categories the last one sums the rest as a "more" tile. */
const SIDE_TILES: Record<WidgetSize, { max: number; perRow: number }> = {
  s: { max: 3, perRow: 1 },
  m: { max: 4, perRow: 2 },
  l: { max: 8, perRow: 4 },
};
/** Categories the bar list names before it sums the rest (the last bar row is the sum). */
const BAR_ROWS: Record<WidgetSize, number> = { s: 4, m: 6, l: 12 };

const SIDE_COL_CLASS: Record<WidgetSize, string> = { s: styles.sideColEven, m: '', l: styles.sideColWide };

export type CategoryTreemapLook = 'treemap' | 'bars';

interface CategoryTreemapProps {
  ads: AdListItem[];
  size: WidgetSize;
  look?: CategoryTreemapLook;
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
export const CategoryTreemap = memo(function CategoryTreemap({ ads, size, look = 'treemap' }: CategoryTreemapProps) {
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
  const summarize = (rest: Tile[]): Tile => ({
    key: '__rest',
    cat: null,
    label: `Weitere (${rest.length})`,
    title: rest.map((t) => `${t.label}: ${formatEuro(t.value)}`).join('\n'),
    count: rest.reduce((s, t) => s + t.count, 0),
    value: rest.reduce((s, t) => s + t.value, 0),
  });

  const open = (tile: Tile) => {
    if (tile.cat) router.push(`/ads?category=${encodeURIComponent(tile.cat)}`);
    else setRestOpen((v) => !v);
  };

  const totalLine = <strong className={styles.total}>Gesamt: {formatEuro(total)}</strong>;
  const header = { title: 'Kategorien nach Wert', desc: 'Wo dein Geld gebunden ist: Summe der aktuellen Preise' };

  if (look === 'bars') {
    // Up to the size's row count; beyond it the last row sums the rest (at l the sum takes the 12th row).
    // A single leftover category is listed itself, never as a sum of one.
    const max = BAR_ROWS[size];
    const fits = named.length <= (size === 'l' ? max : max + 1);
    const shown = fits ? named : named.slice(0, size === 'l' ? max - 1 : max);
    const rest = named.slice(shown.length);
    const restTile = rest.length > 0 ? summarize(rest) : null;
    const withShare = size !== 's';
    const valueOf = (t: Tile) => (withShare ? `${formatEuro(t.value)} · ${percentOf(t.value, total)} %` : formatEuro(t.value));
    const toBar = (t: Tile): BarItem => ({
      key: t.key,
      label: t.label,
      value: valueOf(t),
      share: total > 0 ? t.value / total : 0,
      href: `/ads?category=${encodeURIComponent(t.cat!)}`,
      title: t.title,
    });
    const bars: BarItem[] = shown.map(toBar);
    if (restTile) {
      bars.push({
        key: restTile.key,
        label: restTile.label,
        value: valueOf(restTile),
        share: total > 0 ? restTile.value / total : 0,
        title: restTile.title,
        onClick: () => setRestOpen((v) => !v),
        expanded: restOpen,
      });
      // The opened rest continues the list in the same rows
      if (restOpen) bars.push(...rest.map(toBar));
    }
    return (
      <Panel {...header} footer={totalLine}>
        <BarList items={bars} columns={size === 'l' ? 2 : 1} />
      </Panel>
    );
  }

  const [lead, ...others] = named;
  const layout = SIDE_TILES[size];
  const side = others.slice(0, others.length <= layout.max ? layout.max : layout.max - 1);
  const rest = others.slice(side.length);
  if (rest.length > 0) side.push(summarize(rest));

  const rows: Tile[][] = [];
  for (let i = 0; i < side.length; i += layout.perRow) rows.push(side.slice(i, i + layout.perRow));

  // Only the lead tile scales with its value; the side tiles share their column equally, so a tiny category stays readable.
  // At l the share goes on a second line so the value keeps its room in the narrow tiles.
  const renderTile = (tile: Tile, tone: 'lead' | 'accent' | 'dark', big: boolean) => (
    <TreemapTile
      key={tile.key}
      tone={tone}
      big={big}
      title={tile.title}
      aria-expanded={tile.cat ? undefined : restOpen}
      onClick={() => open(tile)}
      label={tile.label}
      foot={
        size === 'l' ? (
          <>
            <span className={styles.footLine}>{formatEuro(tile.value)}</span>
            <span className={styles.footLine}>{tile.count} · {percentOf(tile.value, total)} %</span>
          </>
        ) : (
          <>{tile.count} · {formatEuro(tile.value)}</>
        )
      }
    />
  );

  return (
    <Panel
      {...header}
      footer={
        size === 's' ? totalLine : (
          <>
            <span>{lead.label} bindet {percentOf(lead.value, total)} % des Gesamtwerts</span>
            {totalLine}
          </>
        )
      }
    >
      <div className={`${styles.treemap} ${size === 's' ? styles.sizeS : size === 'l' ? styles.sizeL : ''}`} data-treemap={size}>
        <div className={`${styles.leadCol} ${size === 'l' ? styles.leadColCompact : ''}`}>
          {renderTile(lead, 'lead', true)}
        </div>
        {rows.length > 0 && (
          <div className={`${styles.sideCol} ${SIDE_COL_CLASS[size]}`}>
            {rows.map((row, r) => (
              <div key={row[0].key} className={size === 'l' ? `${styles.sideRow} ${styles.sideRowWide}` : styles.sideRow} data-side-row="">
                {row.map((tile, i) => renderTile(tile, (r + i) % 2 === 0 ? 'accent' : 'dark', false))}
              </div>
            ))}
          </div>
        )}
      </div>
      {restOpen && rest.length > 0 && <RestList rest={rest} onOpen={open} className={styles.restList} />}
    </Panel>
  );
});

/** The categories behind the "more" tile or row as a clickable list; each one filters the ads list like a tile. */
function RestList({ rest, onOpen, className }: { rest: Tile[]; onOpen: (tile: Tile) => void; className: string }) {
  return (
    <div className={className}>
      <ChoiceList>
        {rest.map((t) => (
          <ChoiceItem key={t.key} title={t.label} trailing={formatEuro(t.value)} onClick={() => onOpen(t)} />
        ))}
      </ChoiceList>
    </div>
  );
}
