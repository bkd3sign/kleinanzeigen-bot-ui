import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useVisibleWidth } from '../useVisibleWidth';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// jsdom has no layout: an element's client width is whatever its data-width says
Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get(this: HTMLElement) { return Number(this.dataset.width ?? 0); } });

let resize: (() => void) | null = null;
Object.assign(globalThis, {
  ResizeObserver: class {
    constructor(cb: () => void) { resize = cb; }
    observe() {}
    unobserve() {}
    disconnect() { resize = null; }
  },
});

function Probe() {
  const [ref, width] = useVisibleWidth<HTMLDivElement>();
  return <div ref={ref} data-testid="probe">{width === null ? 'unset' : width}</div>;
}

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('useVisibleWidth', () => {
  it('measures the sideways scrolling ancestor, not the wide content, and follows its resizes', async () => {
    await act(async () => {
      root.render(
        <div data-width="900">
          <div data-width="390" style={{ overflowX: 'auto' }}>
            <div data-width="1984"><Probe /></div>
          </div>
        </div>,
      );
    });
    const probe = host.querySelector('[data-testid="probe"]')!;
    expect(probe.textContent).toBe('390');
    (host.querySelector('[style]') as HTMLElement).dataset.width = '640';
    await act(async () => { resize?.(); });
    expect(probe.textContent).toBe('640');
  });

  it('falls back to the parent without a scrolling ancestor, and stays unset when nothing is measurable', async () => {
    await act(async () => { root.render(<div data-width="358"><Probe /></div>); });
    expect(host.querySelector('[data-testid="probe"]')!.textContent).toBe('358');
    await act(async () => { root.render(<div key="unmeasured"><Probe /></div>); });
    expect(host.querySelector('[data-testid="probe"]')!.textContent).toBe('unset');
  });
});
