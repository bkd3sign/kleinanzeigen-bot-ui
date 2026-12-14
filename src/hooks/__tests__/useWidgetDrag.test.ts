import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createElement, act, type DragEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useWidgetDrag, type DragSource, type WidgetDrag } from '../useWidgetDrag';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let api: WidgetDrag;
const onDrop = vi.fn();

function Probe() {
  api = useWidgetDrag(onDrop);
  return null;
}

const box = (left: number, top: number, width: number, height: number): DOMRect => ({
  x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON: () => ({}),
});

/** Three half-height cells side by side in a 300 px wide board. */
function makeBoard(): { board: HTMLElement; cells: HTMLElement[] } {
  const board = document.createElement('div');
  board.getBoundingClientRect = () => box(0, 0, 300, 100);
  const cells = [0, 1, 2].map((i) => {
    const cell = document.createElement('div');
    cell.dataset.widgetIndex = String(i);
    cell.getBoundingClientRect = () => box(i * 100, 0, 100, 100);
    board.append(cell);
    return cell;
  });
  return { board, cells };
}

function fakeDrag(init: { currentTarget?: HTMLElement; target?: EventTarget; x?: number; y?: number }): DragEvent<HTMLElement> {
  const event = {
    preventDefault: vi.fn(),
    dataTransfer: { setData: vi.fn(), effectAllowed: '', dropEffect: '' },
    currentTarget: init.currentTarget,
    target: init.target,
    clientX: init.x ?? 0,
    clientY: init.y ?? 0,
    relatedTarget: null,
  };
  return event as unknown as DragEvent<HTMLElement>;
}

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  onDrop.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const mount = () => act(async () => { root.render(createElement(Probe)); });

/** Placeholder target as [index, stack], or null. */
const shown = () => (api.placeholder ? [api.placeholder.index, api.placeholder.stack] : null);

describe('useWidgetDrag', () => {
  it('drop from library inserts at hovered index', async () => {
    await mount();
    const { board, cells } = makeBoard();
    const source: DragSource = { kind: 'library', id: 'quota', size: 's' };

    await act(async () => { api.dragProps(source).onDragStart(fakeDrag({ currentTarget: board })); });
    // Left half of the middle cell: before it
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 120, y: 50 })); });
    expect(shown()).toEqual([1, null]);
    expect(api.placeholder?.size).toBe('s');
    // Right half: after it
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 180, y: 50 })); });
    expect(shown()).toEqual([2, null]);

    await act(async () => { api.dropZoneProps.onDrop(fakeDrag({ currentTarget: board, target: cells[1], x: 180, y: 50 })); });
    expect(onDrop).toHaveBeenCalledExactlyOnceWith(source, { index: 2, stack: null });
    expect(api.placeholder).toBeNull();
  });

  it('uses the pointer y for a cell that spans the full board width and the board end below the last cell', async () => {
    await mount();
    const { board, cells } = makeBoard();
    cells[0].getBoundingClientRect = () => box(0, 0, 300, 100);
    cells[1].getBoundingClientRect = () => box(0, 100, 300, 100);
    cells[2].getBoundingClientRect = () => box(0, 200, 300, 100);
    const source: DragSource = { kind: 'library', id: 'hero', size: 'm' };

    await act(async () => { api.dragProps(source).onDragStart(fakeDrag({ currentTarget: board })); });
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 10, y: 190 })); });
    expect(shown()).toEqual([2, null]);
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 290, y: 110 })); });
    expect(shown()).toEqual([1, null]);
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: board, x: 50, y: 350 })); });
    expect(shown()).toEqual([3, null]);
  });

  it('the top and bottom quarter of a stackable cell stack above or below it', async () => {
    await mount();
    const { board, cells } = makeBoard();
    cells[1].dataset.stackable = '';
    const source: DragSource = { kind: 'board', id: 'quota', from: 0, size: 'm' };

    await act(async () => { api.dragProps(source).onDragStart(fakeDrag({ currentTarget: board })); });
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 180, y: 10 })); });
    expect(shown()).toEqual([1, 'above']);
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 180, y: 50 })); });
    expect(shown()).toEqual([2, null]);
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 180, y: 90 })); });
    expect(shown()).toEqual([1, 'below']);
    await act(async () => { api.dropZoneProps.onDrop(fakeDrag({ currentTarget: board, target: cells[1], x: 180, y: 90 })); });
    expect(onDrop).toHaveBeenCalledExactlyOnceWith(source, { index: 1, stack: 'below' });

    // Cells without the mark, an L widget and the dragged widget's own cell offer no stack
    const large: DragSource = { kind: 'library', id: 'table', size: 'l' };
    await act(async () => { api.dragProps(large).onDragStart(fakeDrag({ currentTarget: board })); });
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 180, y: 90 })); });
    expect(shown()).toEqual([2, null]);
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[2], x: 280, y: 90 })); });
    expect(shown()).toEqual([3, null]);
    const own: DragSource = { kind: 'board', id: 'hero', from: 1, size: 's' };
    await act(async () => { api.dragProps(own).onDragStart(fakeDrag({ currentTarget: board })); });
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 180, y: 90 })); });
    expect(shown()).toBeNull();
  });

  it('the lower widget of a stack can be dropped right behind its own stack; other widgets cannot', async () => {
    await mount();
    const { board, cells } = makeBoard();
    const lower: DragSource = { kind: 'board', id: 'quota', from: 1, size: 'm', stacked: true };
    await act(async () => { api.dragProps(lower).onDragStart(fakeDrag({ currentTarget: board })); });
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 180, y: 50 })); });
    expect(shown()).toEqual([2, null]);
    await act(async () => { api.dropZoneProps.onDrop(fakeDrag({ currentTarget: board, target: cells[1], x: 180, y: 50 })); });
    expect(onDrop).toHaveBeenCalledExactlyOnceWith(lower, { index: 2, stack: null });

    const single: DragSource = { kind: 'board', id: 'hero', from: 1, size: 'm' };
    await act(async () => { api.dragProps(single).onDragStart(fakeDrag({ currentTarget: board })); });
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 180, y: 50 })); });
    expect(shown()).toBeNull();
  });

  it('over a cell in a stack the drop lands before or after the whole stack', async () => {
    await mount();
    const { board, cells } = makeBoard();
    const stack = document.createElement('div');
    stack.dataset.widgetStack = '';
    stack.getBoundingClientRect = () => box(0, 0, 200, 100);
    board.prepend(stack);
    stack.append(cells[0], cells[1]);
    cells[0].getBoundingClientRect = () => box(0, 0, 200, 50);
    cells[1].getBoundingClientRect = () => box(0, 50, 200, 50);
    const source: DragSource = { kind: 'library', id: 'quota', size: 'm' };

    await act(async () => { api.dragProps(source).onDragStart(fakeDrag({ currentTarget: board })); });
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 150, y: 60 })); });
    expect(shown()).toEqual([2, null]);
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 50, y: 60 })); });
    expect(shown()).toEqual([0, null]);
  });

  it('drop of a board widget onto itself is a no-op', async () => {
    await mount();
    const { board, cells } = makeBoard();
    const source: DragSource = { kind: 'board', id: 'hero', from: 1, size: 'm' };

    await act(async () => { api.dragProps(source).onDragStart(fakeDrag({ currentTarget: board })); });
    // Before and after its own cell both leave the order unchanged: no placeholder, no drop
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 110, y: 50 })); });
    expect(api.placeholder).toBeNull();
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[1], x: 190, y: 50 })); });
    expect(api.placeholder).toBeNull();
    await act(async () => { api.dropZoneProps.onDrop(fakeDrag({ currentTarget: board, target: cells[1], x: 190, y: 50 })); });
    expect(onDrop).not.toHaveBeenCalled();

    // Past the next cell it is a real move and reports the index before the removal shift
    await act(async () => { api.dragProps(source).onDragStart(fakeDrag({ currentTarget: board })); });
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[2], x: 290, y: 50 })); });
    expect(shown()).toEqual([3, null]);
    await act(async () => { api.dropZoneProps.onDrop(fakeDrag({ currentTarget: board, target: cells[2], x: 290, y: 50 })); });
    expect(onDrop).toHaveBeenCalledExactlyOnceWith(source, { index: 3, stack: null });
  });

  it('dragend without drop clears the placeholder', async () => {
    await mount();
    const { board, cells } = makeBoard();
    const handlers = api.dragProps({ kind: 'library', id: 'quota', size: 'm' });

    await act(async () => { handlers.onDragStart(fakeDrag({ currentTarget: board })); });
    await act(async () => { api.dropZoneProps.onDragOver(fakeDrag({ currentTarget: board, target: cells[0], x: 10, y: 50 })); });
    expect(shown()).toEqual([0, null]);

    await act(async () => { handlers.onDragEnd(fakeDrag({ currentTarget: board })); });
    expect(api.placeholder).toBeNull();
    expect(onDrop).not.toHaveBeenCalled();
  });
});
