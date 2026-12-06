import { describe, it, expect, afterEach } from 'vitest';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useScrollFade } from '../useScrollFade';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// jsdom has no layout: the test drives scrollWidth/clientWidth and the ResizeObserver callback by hand
const observed = new Set<Element>();
let notify: () => void = () => {};
class FakeResizeObserver {
  constructor(cb: () => void) { notify = cb; }
  observe(el: Element) { observed.add(el); }
  disconnect() { observed.clear(); }
}
Object.assign(globalThis, { ResizeObserver: FakeResizeObserver });

function Track() {
  const ref = useRef<HTMLDivElement>(null);
  useScrollFade(ref);
  return <div ref={ref} data-testid="track"><span>a</span><span>b</span></div>;
}

let root: Root | null = null;
let host: HTMLElement;
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  host.remove();
});

function setWidths(el: HTMLElement, scroll: number, client: number) {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scroll });
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: client });
}

describe('useScrollFade', () => {
  it('drops the end fade once the content shrinks to fit, without the track itself resizing', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    const proto = HTMLElement.prototype;
    Object.defineProperty(proto, 'scrollWidth', { configurable: true, get() { return 420; } });
    Object.defineProperty(proto, 'clientWidth', { configurable: true, get() { return 356; } });
    root = createRoot(host);
    await act(async () => { root!.render(<Track />); });
    const track = host.querySelector<HTMLElement>('[data-testid="track"]')!;
    expect(track.getAttribute('data-fade')).toBe('end');
    // The items are watched, not only the track
    expect([...observed]).toEqual(expect.arrayContaining([track, ...Array.from(track.children)]));

    setWidths(track, 356, 356);
    await act(async () => { notify(); });
    expect(track.hasAttribute('data-fade')).toBe(false);

    // An item added later is watched too and the fade comes back when it overflows
    const badge = document.createElement('span');
    setWidths(track, 420, 356);
    await act(async () => { track.appendChild(badge); await Promise.resolve(); });
    expect(observed.has(badge)).toBe(true);
    expect(track.getAttribute('data-fade')).toBe('end');
    delete (proto as unknown as Record<string, unknown>).scrollWidth;
    delete (proto as unknown as Record<string, unknown>).clientWidth;
  });
});
