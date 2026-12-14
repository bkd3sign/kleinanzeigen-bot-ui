import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useExitPresence } from '../useExitPresence';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

function Surface({ open }: { open: boolean }) {
  const p = useExitPresence(open);
  if (!p.render) return null;
  return (
    <div id="surface" data-closing={p.closing} onAnimationEnd={p.onAnimationEnd}>
      <span id="child" />
    </div>
  );
}

const render = (open: boolean) => act(async () => { root.render(<Surface open={open} />); });
const surface = () => document.getElementById('surface');
const animationEnd = (el: Element) => act(async () => {
  // React listens for the vendor-prefixed name when the environment lacks AnimationEvent (jsdom 31)
  el.dispatchEvent(new Event('animationend', { bubbles: true }));
  el.dispatchEvent(new Event('webkitAnimationEnd', { bubbles: true }));
});

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  Reflect.deleteProperty(Element.prototype, 'animate');
  vi.useRealTimers();
});

describe('useExitPresence with animation support', () => {
  beforeEach(() => {
    Reflect.set(Element.prototype, 'animate', vi.fn());
  });

  it('stays mounted as closing after open turns false, and unmounts on its own animationend', async () => {
    await render(true);
    await render(false);
    expect(surface()?.dataset.closing).toBe('true');
    await animationEnd(surface()!);
    expect(surface()).toBeNull();
  });

  it('ignores the animationend of a child', async () => {
    await render(true);
    await render(false);
    await animationEnd(document.getElementById('child')!);
    expect(surface()).not.toBeNull();
  });

  it('ignores the enter animation while open', async () => {
    await render(true);
    await animationEnd(surface()!);
    expect(surface()).not.toBeNull();
  });

  it('unmounts after the fallback timeout when no animationend arrives', async () => {
    await render(true);
    await render(false);
    await act(async () => { vi.advanceTimersByTime(399); });
    expect(surface()).not.toBeNull();
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(surface()).toBeNull();
  });

  it('stays mounted when reopened before the timeout', async () => {
    await render(true);
    await render(false);
    await act(async () => { vi.advanceTimersByTime(200); });
    await render(true);
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(surface()).not.toBeNull();
    expect(surface()?.dataset.closing).toBe('false');
  });
});

describe('useExitPresence without animation support', () => {
  it('unmounts at once', async () => {
    await render(true);
    expect(surface()).not.toBeNull();
    await render(false);
    expect(surface()).toBeNull();
  });
});
