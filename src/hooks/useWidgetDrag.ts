'use client';

import { useCallback, useMemo, useRef, useState, type DragEvent } from 'react';
import type { StackPosition } from '@/lib/dashboard/layout';
import type { WidgetSize } from '@/lib/dashboard/widget-types';

/** What is dragged: a library card or a widget already on the board (`from` = its layout index). */
export interface DragSource {
  kind: 'library' | 'board';
  id: string;
  from?: number;
  /** Size the placeholder spans */
  size: WidgetSize;
  /** The board widget sits below another one in a stack */
  stacked?: boolean;
}

/** Where a drop lands: an insertion index, or (with `stack`) above or below the widget at `index`. */
export interface DropTarget {
  index: number;
  stack: StackPosition | null;
}

interface DragState {
  source: DragSource;
  /** null while the pointer is not over the board */
  target: DropTarget | null;
}

export interface DragHandlers {
  draggable: true;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: (event: DragEvent<HTMLElement>) => void;
}

export interface DropZoneHandlers {
  onDragOver: (event: DragEvent<HTMLElement>) => void;
  onDragLeave: (event: DragEvent<HTMLElement>) => void;
  onDrop: (event: DragEvent<HTMLElement>) => void;
}

export interface WidgetDrag {
  dragProps: (source: DragSource) => DragHandlers;
  dropZoneProps: DropZoneHandlers;
  /** Where the dragged widget would land; null when it would not move anywhere */
  placeholder: (DropTarget & { size: WidgetSize }) | null;
  /** Id of the board widget being dragged, to dim it */
  draggingId: string | null;
}

/** A cell this wide (relative to the board) sits alone in its row, so the pointer's y decides before/after. */
const FULL_ROW_RATIO = 0.9;
/** The top and bottom quarter of a cell that takes a stack put the dragged widget above or below it. */
const STACK_BAND = 0.25;
const CELL_SELECTOR = '[data-widget-index]';

/**
 * Dropping a board widget right before or after itself leaves the order as it is. The lower widget of a stack is
 * the exception behind itself: that drop takes it out of the stack.
 */
function isNoop(source: DragSource, target: DropTarget): boolean {
  if (target.stack !== null || source.kind !== 'board' || source.from === undefined) return false;
  return target.index === source.from || (target.index === source.from + 1 && source.stacked !== true);
}

/**
 * Drop target for a pointer at (x, y) over the board. A cell marked `data-stackable` stacks in its top or bottom
 * quarter; otherwise the pointer lands before or after the hovered cell, or the whole stack the cell belongs to.
 * Below the last cell it is the end of the board; over a gap it keeps `current`. Cells carry `data-widget-index`.
 */
function dropTargetAt(board: HTMLElement, source: DragSource, target: EventTarget | null, x: number, y: number, current: DropTarget | null): DropTarget | null {
  const cell = target instanceof Element ? target.closest<HTMLElement>(CELL_SELECTOR) : null;
  if (cell && board.contains(cell)) {
    const index = Number(cell.dataset.widgetIndex);
    const rect = cell.getBoundingClientRect();
    const self = source.kind === 'board' && source.from === index;
    if (cell.hasAttribute('data-stackable') && source.size !== 'l' && !self) {
      if (y < rect.top + rect.height * STACK_BAND) return { index, stack: 'above' };
      if (y > rect.bottom - rect.height * STACK_BAND) return { index, stack: 'below' };
    }
    const group = cell.closest<HTMLElement>('[data-widget-stack]') ?? cell;
    const box = group.getBoundingClientRect();
    const fullRow = box.width >= board.getBoundingClientRect().width * FULL_ROW_RATIO;
    const after = fullRow ? y > box.top + box.height / 2 : x > box.left + box.width / 2;
    const indices = [...group.querySelectorAll<HTMLElement>(CELL_SELECTOR)].map((c) => Number(c.dataset.widgetIndex));
    if (indices.length === 0) indices.push(index);
    return { index: after ? Math.max(...indices) + 1 : Math.min(...indices), stack: null };
  }
  const cells = [...board.querySelectorAll<HTMLElement>(CELL_SELECTOR)];
  if (cells.length === 0) return { index: 0, stack: null };
  const lastBottom = Math.max(...cells.map((c) => c.getBoundingClientRect().bottom));
  if (y <= lastBottom) return current;
  return { index: Math.max(...cells.map((c) => Number(c.dataset.widgetIndex))) + 1, stack: null };
}

const sameTarget = (a: DropTarget | null, b: DropTarget | null) => a?.index === b?.index && a?.stack === b?.stack;

/**
 * HTML5 drag & drop for the widget board: `dragProps(source)` for what can be picked up, `dropZoneProps` for the board.
 * `onDrop` gets the target in the current layout (indices before the dragged widget is removed from it).
 */
export function useWidgetDrag(onDrop: (source: DragSource, target: DropTarget) => void): WidgetDrag {
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  const update = useCallback((next: DragState | null) => {
    dragRef.current = next;
    setDrag(next);
  }, []);

  const dragProps = useCallback((source: DragSource): DragHandlers => ({
    draggable: true,
    onDragStart: (event) => {
      const { dataTransfer } = event;
      if (dataTransfer) {
        dataTransfer.setData('text/plain', source.id);
        dataTransfer.effectAllowed = 'move';
        const image = event.currentTarget.closest<HTMLElement>('[data-drag-image]');
        if (image && typeof dataTransfer.setDragImage === 'function') dataTransfer.setDragImage(image, 16, 16);
      }
      update({ source, target: null });
    },
    onDragEnd: () => update(null),
  }), [update]);

  const dropZoneProps = useMemo<DropZoneHandlers>(() => ({
    onDragOver: (event) => {
      const current = dragRef.current;
      if (!current) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      const target = dropTargetAt(event.currentTarget, current.source, event.target, event.clientX, event.clientY, current.target);
      if (!sameTarget(target, current.target)) update({ ...current, target });
    },
    onDragLeave: (event) => {
      const current = dragRef.current;
      if (!current || current.target === null) return;
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      update({ ...current, target: null });
    },
    onDrop: (event) => {
      const current = dragRef.current;
      if (!current) return;
      event.preventDefault();
      update(null);
      if (current.target === null || isNoop(current.source, current.target)) return;
      onDropRef.current(current.source, current.target);
    },
  }), [update]);

  const shown = drag?.target && !isNoop(drag.source, drag.target) ? { ...drag.target, size: drag.source.size } : null;
  return {
    dragProps,
    dropZoneProps,
    placeholder: shown,
    draggingId: drag?.source.kind === 'board' ? drag.source.id : null,
  };
}
