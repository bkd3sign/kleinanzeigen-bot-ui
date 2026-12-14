import { describe, it, expect, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useIsWide } from '../useIsWide';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | null = null;
let host: HTMLElement | null = null;

/** A window `width` px wide that answers `(min-width: Npx)` queries. */
function stubWindowWidth(width: number) {
  vi.stubGlobal('matchMedia', (query: string) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? 0);
    return { matches: width >= min, media: query, addEventListener: () => {}, removeEventListener: () => {} };
  });
}

function Probe({ minWidth }: { minWidth?: number }) {
  return <span>{String(useIsWide(minWidth))}</span>;
}

function mount(minWidth?: number): string {
  host = document.createElement('div');
  root = createRoot(host);
  act(() => root!.render(<Probe minWidth={minWidth} />));
  return host.textContent ?? '';
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host = null;
  vi.unstubAllGlobals();
});

describe('useIsWide', () => {
  it('a 600px window is above the phone breakpoint', () => {
    stubWindowWidth(600);
    expect(mount()).toBe('true');
  });

  it('a 600px window is below a 680px minimum width', () => {
    stubWindowWidth(600);
    expect(mount(680)).toBe('false');
  });

  it('a 680px window meets a 680px minimum width', () => {
    stubWindowWidth(680);
    expect(mount(680)).toBe('true');
  });
});
