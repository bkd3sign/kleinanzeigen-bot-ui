'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { EmptyState, PageLoader, UiIcon } from '@/components/ui';
import { useDashboardData } from '@/hooks/useDashboardData';
import type { DashboardEditor } from '@/hooks/useDashboardEditor';
import { useIsWide } from '@/hooks/useIsWide';
import { useWidgetDrag, type DragHandlers } from '@/hooks/useWidgetDrag';
import { canTakeStack, familyIndex, familyOf, groupStacks, insertWidget, moveWidget, releaseStack, removeWidget, resizeWidget, rowSpans, stackOnto, stackSize, stepTarget, switchLook, type StackPosition } from '@/lib/dashboard/layout';
import type { LayoutItem, WidgetSize } from '@/lib/dashboard/widget-types';
import { QUOTA_LINK_EVENT } from '@/lib/dashboard/quota-link';
import { WIDGETS, getWidget } from '../widgets/registry';
import type { DashboardData, WidgetDefinition } from '../widgets/types';
import { WidgetChrome } from './WidgetChrome';
import { WidgetErrorBoundary } from './WidgetErrorBoundary';
import { WidgetLibrary } from './WidgetLibrary';
import { WidgetPreviewModal } from './WidgetPreviewModal';
import styles from './WidgetBoard.module.scss';

/** From this window width the board shows columns (WidgetBoard.module.scss); below it, edit mode works like on phones. */
const BOARD_COLUMNS_MIN_WIDTH = 680;

/** Grid columns of a cell on desktops, wide tablets and tablets, from `rowSpans` */
interface CellSpan {
  desktop: number;
  wideTablet: number;
  tablet: number;
}

/** Grid columns as custom properties: the board's rules pick the one for the width, phones use the full width. */
const spanStyle = (span: CellSpan) =>
  ({ '--cell-span': span.desktop, '--cell-span-wide-tablet': span.wideTablet, '--cell-span-tablet': span.tablet }) as CSSProperties;

/** A widget in render order with its layout index. */
interface WidgetEntry {
  kind: 'widget';
  item: LayoutItem;
  index: number;
  widget: WidgetDefinition;
}

/** A board cell in render order: a widget or the drop placeholder while dragging (`stack`: it previews a stack). */
type BoardEntry = { kind: 'placeholder'; size: WidgetSize; stack: StackPosition | null } | WidgetEntry;

interface WidgetCellProps {
  item: LayoutItem;
  index: number;
  widget: WidgetDefinition;
  data: DashboardData;
  /** Columns of a cell of its own; absent inside a stack, whose wrapper spans the columns */
  span?: CellSpan;
  /** Edit-mode bar above the widget; absent in view mode */
  chrome?: ReactNode;
  /** While editing: a dragged widget may stack above or below this one */
  stackable?: boolean;
  /** Link target: `quota` on the first quota look on the board */
  anchor?: string;
  dragging?: boolean;
}

/** One grid cell: spans its row share and renders the widget at its chosen size; the cell is a size container, so the widget arranges its content for the width. */
function WidgetCell({ item, index, widget, data, span, chrome, stackable, anchor, dragging }: WidgetCellProps) {
  const { Component } = widget;
  const isEditing = chrome != null;
  const classes = [styles.cell, isEditing && styles.cellEditing, !span && styles.stackItem].filter(Boolean).join(' ');
  return (
    <div
      id={anchor}
      className={classes}
      style={span && spanStyle(span)}
      data-widget-id={item.id}
      data-widget-index={index}
      data-size={item.size}
      data-look={widget.look}
      data-dragging={dragging || undefined}
      data-stackable={stackable || undefined}
      data-drag-image={isEditing ? '' : undefined}
    >
      {chrome}
      <WidgetErrorBoundary resetKey={item.size} title={widget.title}>
        <Component data={data} size={item.size} />
      </WidgetErrorBoundary>
    </div>
  );
}

/** The widget the preview shows; `index` when it was opened from a widget on the board. */
interface PreviewTarget {
  id: string;
  size: WidgetSize;
  index?: number;
}

interface WidgetBoardProps {
  /** The arrangement, and while editing its draft: every change here is stored with „Fertig“ */
  editor: DashboardEditor;
}

/** The user's widgets on the 12-column dashboard grid, in their arrangement; in edit mode with the library, drag & drop and size/order controls. */
export function WidgetBoard({ editor }: WidgetBoardProps) {
  const { layout, unseen, isLoading: layoutLoading, isError: layoutError, editing: editRequested, change } = editor;
  const { data, isLoading: dataLoading } = useDashboardData();
  const isWide = useIsWide(BOARD_COLUMNS_MIN_WIDTH);
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  // Without a loaded arrangement, an edit would overwrite the stored one with the defaults
  const editing = editRequested && !layoutError;
  const ready = !layoutLoading && !dataLoading;
  // Links to the quota card (job output) land on `#quota`: the first quota look on the board carries it
  const quotaIndex = layout.findIndex((item) => getWidget(item.id)?.family === 'quota');

  // A quota link (the hash on arrival, or the event when the dashboard is already open) is handled once the board
  // is shown: scroll to the quota cell, or open the preview of the quota widget, which offers to add it.
  const quotaRequested = useRef(false);
  const showQuota = () => {
    if (!ready || !quotaRequested.current) return;
    quotaRequested.current = false;
    if (quotaIndex >= 0) {
      document.getElementById('quota')?.scrollIntoView({ block: 'center' });
      return;
    }
    const quota = getWidget('quota');
    if (quota) setPreview({ id: quota.id, size: quota.defaultSize });
  };
  const showQuotaRef = useRef(showQuota);
  showQuotaRef.current = showQuota;
  useEffect(() => {
    if (window.location.hash === '#quota') quotaRequested.current = true;
    const onQuotaLink = () => {
      quotaRequested.current = true;
      showQuotaRef.current();
    };
    window.addEventListener(QUOTA_LINK_EVENT, onQuotaLink);
    return () => window.removeEventListener(QUOTA_LINK_EVENT, onQuotaLink);
  }, []);
  useEffect(() => {
    showQuotaRef.current();
  }, [ready]);

  const drag = useWidgetDrag((source, target) => {
    const moved = source.from === undefined ? undefined : layout[source.from];
    // The layout may have changed since the drag started (a refetch, a late answer)
    if (source.kind === 'board' ? moved?.id !== source.id : !getWidget(source.id)) return;
    const item = moved ?? { id: source.id, size: source.size };
    if (target.stack) {
      change(stackOnto(layout, item, source.from, target.index, target.stack));
      return;
    }
    if (source.from === undefined) {
      change(insertWidget(layout, item, target.index));
      return;
    }
    // The index counts the dragged widget itself: past it, the removal shifts the target one place up.
    // The lower widget of a stack dropped right behind it stays in place and only leaves the stack.
    const to = target.index > source.from ? target.index - 1 : target.index;
    change(to === source.from ? releaseStack(layout, source.from) : moveWidget(layout, source.from, to));
  });

  if (!ready) return <PageLoader />;

  const placedIds = new Set(layout.map((item) => item.id));
  const addWidget = (id: string, size?: WidgetSize) => {
    const widget = getWidget(id);
    if (widget) change(insertWidget(layout, { id, size: size ?? widget.defaultSize }, layout.length));
  };
  /** Preview opened from the library: a family on the board opens at its placed look and switches it, else the preview adds the chosen look. */
  const previewFromLibrary = (id: string) => {
    const index = familyIndex(layout, id, WIDGETS);
    if (index >= 0) {
      setPreview({ id: layout[index].id, size: layout[index].size, index });
      return;
    }
    const widget = getWidget(id);
    if (widget) setPreview({ id, size: widget.defaultSize });
  };
  const handlersFor = (id: string, index: number, size: WidgetSize, stacked: boolean): DragHandlers | undefined => (
    editing && isWide ? drag.dragProps({ kind: 'board', id, from: index, size, stacked }) : undefined
  );

  // Cells in board order, the drop placeholder included, so every row fills the width with it in place;
  // a stack preview puts it above or below its target widget
  const entries: BoardEntry[] = [];
  const drop = drag.placeholder;
  const placeholder: BoardEntry | null = drop && { kind: 'placeholder', size: drop.size, stack: drop.stack };
  layout.forEach((item, index) => {
    const here = drop?.index === index && placeholder;
    if (here && drop?.stack !== 'below') entries.push(here);
    const widget = getWidget(item.id);
    if (widget) entries.push({ kind: 'widget', item, index, widget });
    if (here && drop?.stack === 'below') entries.push(here);
  });
  if (placeholder && drop && !drop.stack && drop.index >= layout.length) entries.push(placeholder);
  // A stacked widget shares the cell of the one right before it; a stack preview joins its target widget
  const groups = groupStacks(entries, (entry, previous) => {
    if (entry.kind === 'placeholder') return entry.stack === 'below' && previous.kind === 'widget';
    if (previous.kind === 'placeholder') return previous.stack === 'above';
    return entry.item.stacked === true && entry.index === previous.index + 1;
  });
  const cellSizes = groups.map((group) => stackSize(group.map((entry) => (entry.kind === 'placeholder' ? entry.size : entry.item.size))));
  const desktopSpans = rowSpans(cellSizes);
  const wideTabletSpans = rowSpans(cellSizes, 'wideTablet');
  const tabletSpans = rowSpans(cellSizes, 'tablet');
  const spanAt = (position: number): CellSpan => ({ desktop: desktopSpans[position], wideTablet: wideTabletSpans[position], tablet: tabletSpans[position] });

  const renderWidget = ({ item, index, widget }: WidgetEntry, span?: CellSpan) => {
    const looks = familyOf(WIDGETS, item.id).map((look) => ({ id: look.id, label: look.lookLabel }));
    const chrome = editing && (
      <WidgetChrome
        widget={widget}
        size={item.size}
        looks={looks}
        isFirst={index === 0}
        isLast={index === layout.length - 1}
        showSizes={isWide}
        stacked={isWide && item.stacked === true}
        dragHandlers={handlersFor(item.id, index, item.size, item.stacked === true)}
        onResize={(size) => change(resizeWidget(layout, index, size, WIDGETS))}
        onLook={(id) => change(switchLook(layout, index, id, WIDGETS))}
        onUnstack={() => change(releaseStack(layout, index))}
        onMove={(delta) => change(moveWidget(layout, index, stepTarget(layout, index, delta)))}
        onRemove={() => change(removeWidget(layout, index))}
        onInfo={() => setPreview({ id: item.id, size: item.size, index })}
      />
    );
    return (
      <WidgetCell
        key={item.id}
        item={item}
        index={index}
        widget={widget}
        data={data}
        span={span}
        chrome={chrome || undefined}
        stackable={editing && isWide && canTakeStack(layout, index)}
        anchor={index === quotaIndex ? 'quota' : undefined}
        dragging={drag.draggingId === item.id}
      />
    );
  };

  const renderEntry = (entry: BoardEntry, span?: CellSpan) => {
    if (entry.kind === 'widget') return renderWidget(entry, span);
    return (
      <div key="placeholder" className={span ? styles.placeholder : `${styles.placeholder} ${styles.stackItem}`} style={span && spanStyle(span)} data-widget-placeholder aria-hidden="true">
        {entry.stack ? 'Hier stapeln' : 'Hier ablegen'}
      </div>
    );
  };

  // Every cell sits in a wrapper keyed by its first widget, so a stack preview joins a widget to the stack
  // without remounting it; only real stacks carry the stack marks. A lone drop placeholder needs no wrapper.
  const cells: ReactNode[] = groups.map((group, position) => {
    const head = group.find((entry): entry is WidgetEntry => entry.kind === 'widget');
    if (!head) return renderEntry(group[0], spanAt(position));
    const isStack = group.length > 1;
    return (
      <div key={`group-${head.item.id}`} className={styles.stack} style={spanStyle(spanAt(position))} data-widget-stack={isStack || undefined} data-editing={(isStack && editing) || undefined}>
        {group.map((entry) => renderEntry(entry))}
      </div>
    );
  });
  if (layout.length === 0) {
    cells.push(
      <div key="empty" className={styles.emptyBoard}>
        <EmptyState
          icon={<UiIcon name="sliders" size={null} />}
          title="Keine Widgets auf dem Dashboard"
          message={editing ? 'Füge Widgets aus der Bibliothek hinzu.' : 'Mit „Anpassen“ stellst du dein Dashboard zusammen.'}
        />
      </div>,
    );
  }

  const board = (
    <div
      className={`${styles.board} animStagger`}
      data-dashboard-board
      data-editing={editing || undefined}
      {...(editing && isWide ? drag.dropZoneProps : undefined)}
    >
      {cells}
    </div>
  );
  const previewModal = (
    <WidgetPreviewModal
      widgetId={preview?.id ?? null}
      size={preview?.size ?? 'm'}
      data={data}
      placed={preview?.index !== undefined ? layout[preview.index] : undefined}
      onClose={() => setPreview(null)}
      onConfirm={preview ? (id, size) => {
        const { index } = preview;
        if (index === undefined) addWidget(id, size);
        else change(resizeWidget(id === layout[index]?.id ? layout : switchLook(layout, index, id, WIDGETS), index, size, WIDGETS));
        setPreview(null);
      } : undefined}
    />
  );
  // One element tree for view and edit mode, so switching never remounts the cells
  return (
    <>
      <div className={editing ? styles.editLayout : undefined}>
        <div className={styles.boardColumn}>{board}</div>
        {editing && (
          <WidgetLibrary
            widgets={WIDGETS}
            data={data}
            placedIds={placedIds}
            unseen={new Set(unseen)}
            dragProps={isWide ? drag.dragProps : undefined}
            onAdd={(id) => addWidget(id)}
            onPreview={previewFromLibrary}
          />
        )}
      </div>
      {previewModal}
    </>
  );
}
