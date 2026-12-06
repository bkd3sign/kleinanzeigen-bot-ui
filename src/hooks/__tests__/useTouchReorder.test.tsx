import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { pointer } from '@/test-utils/pointer-event';
import { useTouchReorder, LONG_PRESS_MS, REORDER_INDEX_ATTR } from '../useTouchReorder';

vi.mock('@/lib/pwa/haptics', () => ({ haptic: vi.fn() }));
import { haptic } from '@/lib/pwa/haptics';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const onMove = vi.fn();
let state: { draggingIndex: number | null; overIndex: number | null };
let root: Root;
let host: HTMLElement;

function Harness() {
  const reorder = useTouchReorder(3, onMove);
  state = reorder;
  return (
    <div ref={reorder.gridRef}>
      {[0, 1, 2].map((i) => (
        <div key={i} data-testid={`tile-${i}`} {...{ [REORDER_INDEX_ATTR]: i }} {...reorder.bind(i)} />
      ))}
    </div>
  );
}

const tile = (i: number) => host.querySelector<HTMLElement>(`[data-testid="tile-${i}"]`)!;
const fire = (el: HTMLElement, type: string, x: number, y: number, pointerType = 'touch') =>
  act(async () => { el.dispatchEvent(pointer(type, { pointerId: 1, clientX: x, clientY: y, pointerType })); });
const elapse = (ms: number) => act(async () => { vi.advanceTimersByTime(ms); });

beforeEach(async () => {
  vi.useFakeTimers();
  onMove.mockReset();
  vi.mocked(haptic).mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<Harness />); });
  document.elementFromPoint = vi.fn(() => tile(2));
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('useTouchReorder', () => {
  it('long press then move reorders', async () => {
    await fire(tile(0), 'pointerdown', 10, 10);
    await elapse(LONG_PRESS_MS);
    expect(state.draggingIndex).toBe(0);
    expect(haptic).toHaveBeenCalledWith('tap');
    await fire(tile(0), 'pointermove', 200, 10);
    expect(state.overIndex).toBe(2);
    await fire(tile(0), 'pointerup', 200, 10);
    expect(onMove).toHaveBeenCalledWith(0, 2);
    expect(state.draggingIndex).toBeNull();
    expect(state.overIndex).toBeNull();
  });

  it('short touch does not start drag (scroll stays)', async () => {
    await fire(tile(0), 'pointerdown', 10, 10);
    await elapse(LONG_PRESS_MS - 100);
    await fire(tile(0), 'pointerup', 10, 10);
    await elapse(LONG_PRESS_MS);
    expect(state.draggingIndex).toBeNull();
    expect(onMove).not.toHaveBeenCalled();

    // A finger that moves before the press fires is scrolling the page.
    await fire(tile(0), 'pointerdown', 10, 10);
    await fire(tile(0), 'pointermove', 10, 80);
    await elapse(LONG_PRESS_MS);
    expect(state.draggingIndex).toBeNull();
    await fire(tile(0), 'pointerup', 10, 80);
    expect(onMove).not.toHaveBeenCalled();
  });

  it('mouse pointer ignored (HTML5 path)', async () => {
    await fire(tile(0), 'pointerdown', 10, 10, 'mouse');
    await elapse(LONG_PRESS_MS * 2);
    expect(state.draggingIndex).toBeNull();
    await fire(tile(0), 'pointerup', 10, 10, 'mouse');
    expect(onMove).not.toHaveBeenCalled();
  });

  it('releasing over the dragged tile or cancelling moves nothing', async () => {
    await fire(tile(0), 'pointerdown', 10, 10);
    await elapse(LONG_PRESS_MS);
    document.elementFromPoint = vi.fn(() => tile(0));
    await fire(tile(0), 'pointermove', 12, 10);
    expect(state.overIndex).toBeNull();
    await fire(tile(0), 'pointerup', 12, 10);

    document.elementFromPoint = vi.fn(() => tile(1));
    await fire(tile(0), 'pointerdown', 10, 10);
    await elapse(LONG_PRESS_MS);
    await fire(tile(0), 'pointermove', 100, 10);
    await fire(tile(0), 'pointercancel', 100, 10);
    expect(onMove).not.toHaveBeenCalled();
    expect(state.draggingIndex).toBeNull();
  });
});

describe('useTouchReorder scroll veto (iOS)', () => {
  const touchmove = (target: EventTarget = tile(0)) => {
    const ev = new Event('touchmove', { bubbles: true, cancelable: true });
    target.dispatchEvent(ev);
    return ev.defaultPrevented;
  };

  it('registers a non-passive touchmove listener on the grid at mount, none on the window', async () => {
    const gridSpy = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    const windowSpy = vi.spyOn(window, 'addEventListener');
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    await act(async () => { root.render(<Harness />); });
    expect(gridSpy.mock.calls.some(([type, , options]) => type === 'touchmove' && (options as AddEventListenerOptions).passive === false)).toBe(true);
    expect(windowSpy.mock.calls.some(([type]) => type === 'touchmove')).toBe(false);
    gridSpy.mockRestore();
    windowSpy.mockRestore();
  });

  it('prevents touchmove only while a drag is active', async () => {
    await fire(tile(0), 'pointerdown', 10, 10);
    expect(touchmove()).toBe(false);
    await elapse(LONG_PRESS_MS - 10);
    expect(touchmove()).toBe(false);
    await elapse(10);
    expect(state.draggingIndex).toBe(0);
    expect(touchmove()).toBe(true);
    await fire(tile(0), 'pointerup', 10, 10);
    expect(touchmove()).toBe(false);
  });

  it('does not touch scrolling outside the grid, even during a drag', async () => {
    await fire(tile(0), 'pointerdown', 10, 10);
    await elapse(LONG_PRESS_MS);
    expect(state.draggingIndex).toBe(0);
    expect(touchmove(document.body)).toBe(false);
  });

  it('removes the listener when the grid goes away', async () => {
    const removed = vi.spyOn(HTMLElement.prototype, 'removeEventListener');
    await act(async () => { root.unmount(); });
    expect(removed.mock.calls.some(([type]) => type === 'touchmove')).toBe(true);
    removed.mockRestore();
    root = createRoot(host);
  });
});
