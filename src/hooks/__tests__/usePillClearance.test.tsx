import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, createRef, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { usePillClearance, PILL_CLEARANCE_VAR } from '../usePillClearance';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

class FakeObserver {
  static last: FakeObserver | null = null;
  disconnected = false;
  constructor(public callback: () => void) { FakeObserver.last = this; }
  observe() {}
  disconnect() { this.disconnected = true; }
}

let root: Root;
let host: HTMLElement;
const clearance = () => document.documentElement.style.getPropertyValue(PILL_CLEARANCE_VAR);

function Probe({ active, pillRef }: { active: boolean; pillRef: RefObject<HTMLDivElement | null> }) {
  usePillClearance(pillRef, active, 'jobs');
  return <div ref={pillRef} />;
}

const mount = async (active: boolean, pillTop: number) => {
  const pillRef = createRef<HTMLDivElement>();
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: pillTop } as DOMRect);
  await act(async () => { root.render(<Probe active={active} pillRef={pillRef} />); });
};

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', FakeObserver);
  Object.defineProperty(window, 'innerHeight', { value: 900, configurable: true });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty(PILL_CLEARANCE_VAR);
});

describe('usePillClearance', () => {
  it('publishes the space the floating pill takes at the bottom of the viewport (its height plus its distance to the edge)', async () => {
    await mount(true, 848); // pill top at 848 of 900: 52 px
    expect(clearance()).toBe('52px');
  });

  it('follows a size change of the pill', async () => {
    await mount(true, 848);
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 820 } as DOMRect);
    await act(async () => { FakeObserver.last?.callback(); });
    expect(clearance()).toBe('80px');
  });

  it('leaves nothing behind while no pill is shown (no extra space)', async () => {
    await mount(false, 848);
    expect(clearance()).toBe('');
  });

  it('removes the value again when the pill goes away', async () => {
    await mount(true, 848);
    expect(clearance()).toBe('52px');
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    expect(clearance()).toBe('');
  });
});
