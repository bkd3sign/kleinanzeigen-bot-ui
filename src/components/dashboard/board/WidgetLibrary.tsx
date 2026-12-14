'use client';

import { useId, useMemo, useState } from 'react';
import { Badge, Button, Chip, ChipRow, CountBadge, EmptyState, FieldHint, SearchField, UiIcon } from '@/components/ui';
import type { DragHandlers, DragSource } from '@/hooks/useWidgetDrag';
import { familyOf } from '@/lib/dashboard/layout';
import { WIDGET_CATEGORY_LABELS } from '@/lib/dashboard/widget-meta';
import type { WidgetCategory, WidgetMeta } from '@/lib/dashboard/widget-types';
import type { DashboardData, WidgetDefinition } from '../widgets/types';
import { ScaledWidget } from './ScaledWidget';
import { SIZE_HINTS, SIZE_LABELS } from './widget-sizes';
import styles from './WidgetLibrary.module.scss';

const CATEGORIES = Object.keys(WIDGET_CATEGORY_LABELS) as WidgetCategory[];

interface WidgetLibraryProps {
  widgets: readonly WidgetDefinition[];
  /** The board's data, for the live preview on each card */
  data: DashboardData;
  /** Ids already on the board */
  placedIds: ReadonlySet<string>;
  /** Family ids the user has not seen yet: their cards carry „Neu“ */
  unseen: ReadonlySet<string>;
  /** Present on wide screens only: cards of families with no widget on the board can be dragged */
  dragProps?: (source: DragSource) => DragHandlers;
  onAdd: (id: string) => void;
  /** Opens the preview of a family's first look, where its other looks can be chosen and added */
  onPreview: (id: string) => void;
}

function matches(widget: WidgetMeta, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return needle === '' || widget.title.toLowerCase().includes(needle) || widget.description.toLowerCase().includes(needle);
}

/**
 * One card per family (its first look, previewed live at its smallest size) with search and category filter: each can
 * be previewed, added at its default size or (wide screens) dragged onto the board while no look of the family stands
 * there. Further looks are chosen in the preview. It folds into a slim rail, so the board gets its full width and the
 * widgets their real size.
 */
export function WidgetLibrary({ widgets, data, placedIds, unseen, dragProps, onAdd, onPreview }: WidgetLibraryProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<WidgetCategory | null>(null);
  const [missingOnly, setMissingOnly] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const bodyId = useId();
  const heads = useMemo(() => widgets.filter((widget) => widget.id === widget.family), [widgets]);
  const isPlaced = (head: WidgetDefinition) => familyOf(widgets, head.id).some((look) => placedIds.has(look.id));
  const missingCount = heads.filter((head) => !isPlaced(head)).length;
  // The chip is gone at 0 (everything is on the board), so a filter still set falls back to all
  const onlyMissing = missingOnly && missingCount > 0;
  const visible = heads.filter(
    (widget) => (category === null || widget.category === category) && (!onlyMissing || !isPlaced(widget)) && matches(widget, query),
  );

  const toggle = (
    <Button
      size="iconSm"
      variant="outline"
      aria-label={collapsed ? 'Bibliothek einblenden' : 'Bibliothek ausblenden'}
      title={collapsed ? 'Bibliothek einblenden' : 'Bibliothek ausblenden – das Dashboard bekommt die volle Breite'}
      aria-expanded={!collapsed}
      aria-controls={collapsed ? undefined : bodyId}
      onClick={() => setCollapsed((value) => !value)}
    >
      {/* Beside the board the library folds to the right, above it (tablets, phones) it folds up */}
      <span className={styles.arrowBeside}><UiIcon name={collapsed ? 'chevronLeft' : 'chevronRight'} size={14} /></span>
      <span className={styles.arrowAbove}><UiIcon name={collapsed ? 'chevronDown' : 'chevronUp'} size={14} /></span>
    </Button>
  );

  if (collapsed) {
    return (
      <aside className={`${styles.library} ${styles.libraryCollapsed}`} aria-label="Widget-Bibliothek" data-widget-library data-collapsed="true">
        <div className={styles.rail}>
          {toggle}
          <span className={styles.railLabel}>Widgets</span>
        </div>
      </aside>
    );
  }

  return (
    <aside className={styles.library} aria-label="Widget-Bibliothek" data-widget-library>
      <div className={styles.head}>
        <div className={styles.titleRow}>
          <h3 className={styles.title}>Widgets</h3>
          {toggle}
        </div>
        <FieldHint>{dragProps ? 'Ziehe ein Widget auf das Dashboard oder füge es mit „+ Hinzufügen“ ans Ende.' : 'Füge ein Widget mit „+ Hinzufügen“ ans Ende des Dashboards.'}</FieldHint>
        <SearchField value={query} onChange={setQuery} onClear={() => setQuery('')} placeholder="Widgets suchen…" aria-label="Widgets suchen" />
        <ChipRow scroll className={styles.categories}>
          <Chip active={category === null && !onlyMissing} count={heads.length} countLabel="Widgets" onClick={() => { setCategory(null); setMissingOnly(false); }}>Alle</Chip>
          {missingCount > 0 && (
            <Chip active={onlyMissing} count={missingCount} countLabel="Widgets" onClick={() => { setCategory(null); setMissingOnly(true); }}>Nicht im Dashboard</Chip>
          )}
          {CATEGORIES.map((id) => (
            <Chip key={id} data-category={id} active={category === id} count={heads.filter((h) => h.category === id).length} countLabel="Widgets" onClick={() => { setCategory(id); setMissingOnly(false); }}>{WIDGET_CATEGORY_LABELS[id]}</Chip>
          ))}
        </ChipRow>
      </div>
      <div id={bodyId} className={styles.list}>
        {visible.map((head) => {
          const placed = isPlaced(head);
          const handlers = !placed && dragProps ? dragProps({ kind: 'library', id: head.id, size: head.defaultSize }) : undefined;
          return (
            <article key={head.id} className={styles.card} data-library-widget={head.id} data-placed={placed || undefined} {...handlers}>
              <div className={styles.preview} aria-hidden="true">
                <ScaledWidget widget={head} size={head.sizes[0]} data={data} flush />
              </div>
              <div className={styles.cardBody}>
                <h4 className={styles.cardTitle}>{head.title}{unseen.has(head.family) && <> <Badge variant="info" compact>Neu</Badge></>}</h4>
                <p className={styles.cardText}>{head.description}</p>
                <ul className={styles.sizes} aria-label="Größen">
                  {head.sizes.map((size) => (
                    <li key={size}><Badge variant="muted" compact title={SIZE_HINTS[size]}>{SIZE_LABELS[size]}</Badge></li>
                  ))}
                </ul>
                <div className={styles.cardActions}>
                  <Button size="sm" variant="outline" onClick={() => onPreview(head.id)}>Vorschau & Erklärung</Button>
                  {placed ? (
                    <Badge variant="muted">auf dem Dashboard</Badge>
                  ) : (
                    <Button size="sm" variant="primary" onClick={() => onAdd(head.id)}>+ Hinzufügen</Button>
                  )}
                </div>
              </div>
            </article>
          );
        })}
        {visible.length === 0 && <EmptyState title="Kein Widget gefunden" message="Passe die Suche oder die Kategorie an." />}
      </div>
    </aside>
  );
}
