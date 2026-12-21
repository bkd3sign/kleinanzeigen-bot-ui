import { describe, it, expect, vi } from 'vitest';
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { useSwipeRightClose } from '../useSwipeRightClose';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function Drawer({ onClose, enabled = true }: { onClose: () => void; enabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const swipe = useSwipeRightClose(ref, onClose, enabled);
  return <div ref={ref} data-testid="drawer" {...swipe}><button data-testid="row" /></div>;
}

function pointer(type: string, x: number, y = 0) {
  // jsdom has no PointerEvent: a plain event with the fields the hook reads
  return Object.assign(new Event(type, { bubbles: true }), { clientX: x, clientY: y, pointerId: 1 });
}

/** A finished CSS transition of one property, dispatched on `el` (bubbles like the real one). */
const transitionEnd = (el: Element, propertyName = 'transform') =>
  act(async () => { el.dispatchEvent(Object.assign(new Event('transitionend', { bubbles: true }), { propertyName })); });

async function swipe(el: HTMLElement, dx: number, dy = 0) {
  await act(async () => {
    el.dispatchEvent(pointer('pointerdown', 100));
    el.dispatchEvent(pointer('pointermove', 100 + dx, dy));
    el.dispatchEvent(pointer('pointerup', 100 + dx, dy));
  });
}

async function setup(enabled = true) {
  const onClose = vi.fn();
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const render = (on: boolean) => act(async () => { root.render(<Drawer onClose={onClose} enabled={on} />); });
  await render(enabled);
  const el = host.querySelector<HTMLElement>('[data-testid="drawer"]')!;
  return { el, onClose, render, done: async () => { await act(async () => root.unmount()); host.remove(); } };
}

describe('useSwipeRightClose', () => {
  it('follows the finger to the right', async () => {
    const { el, done } = await setup();
    await act(async () => {
      el.dispatchEvent(pointer('pointerdown', 100));
      el.dispatchEvent(pointer('pointermove', 140));
    });
    expect(el.style.transform).toBe('translateX(40px)');
    await done();
  });

  it('closes after a swipe past 80px once the drawer\'s own slide-out ends, and stays out until hidden', async () => {
    const { el, onClose, render, done } = await setup();
    await swipe(el, 120);
    expect(el.style.transform).toBe('translateX(100%)');
    expect(onClose).not.toHaveBeenCalled();
    await transitionEnd(el);
    expect(onClose).toHaveBeenCalledTimes(1);
    // The offset is cleared only when the drawer is hidden, so no frame shows it fully open again
    expect(el.style.transform).toBe('translateX(100%)');
    await render(false);
    expect(el.style.transform).toBe('');
    await done();
  });

  it('ignores a child\'s transition and other properties of the drawer', async () => {
    const { el, onClose, done } = await setup();
    await swipe(el, 120);
    await transitionEnd(el.querySelector('[data-testid="row"]')!);
    await transitionEnd(el, 'background-color');
    expect(onClose).not.toHaveBeenCalled();
    await transitionEnd(el);
    expect(onClose).toHaveBeenCalledTimes(1);
    await done();
  });

  it('another close path during the slide-out leaves no stale handler that closes the next drawer', async () => {
    const { el, onClose, render, done } = await setup();
    await swipe(el, 120);
    await render(false); // closed by something else mid-slide
    expect(el.style.transform).toBe('');
    await render(true);
    await transitionEnd(el);
    expect(onClose).not.toHaveBeenCalled();
    await done();
  });

  it('snaps back after a short swipe', async () => {
    const { el, onClose, done } = await setup();
    await swipe(el, 50);
    expect(el.style.transform).toBe('');
    await transitionEnd(el);
    expect(onClose).not.toHaveBeenCalled();
    await done();
  });

  it('ignores a vertical gesture (the body scrolls) and a swipe to the left', async () => {
    const { el, onClose, done } = await setup();
    await swipe(el, 20, 120);
    await swipe(el, -150);
    expect(el.style.transform).toBe('');
    expect(onClose).not.toHaveBeenCalled();
    await done();
  });

  it('does nothing while disabled', async () => {
    const { el, onClose, done } = await setup(false);
    await swipe(el, 150);
    expect(el.style.transform).toBe('');
    expect(onClose).not.toHaveBeenCalled();
    await done();
  });
});
