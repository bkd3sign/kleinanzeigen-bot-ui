import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, usePathname: () => '/ads' }));
vi.mock('@/components/ui/Modal/Modal', () => ({ showConfirm: vi.fn() }));

import { useTransitionRouter } from '../useTransitionRouter';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

interface DocumentWithVt {
  startViewTransition?: unknown;
}

let root: Root;
let host: HTMLElement;
let router: AppRouterInstance;

function Page() {
  router = useTransitionRouter();
  return null;
}

beforeEach(async () => {
  vi.useFakeTimers();
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false }) });
  window.history.replaceState(null, '', '/ads');
  const doc: DocumentWithVt = document;
  doc.startViewTransition = vi.fn((cb: () => void | Promise<void>) => {
    void Promise.resolve(cb()).then(() => { captured = Date.now(); });
    return { finished: new Promise<void>(() => {}) };
  });
  captured = 0;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<Page />); });
});

afterEach(async () => {
  const doc: DocumentWithVt = document;
  delete doc.startViewTransition;
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

let captured = 0;

describe('useTransitionRouter when the caller unmounts with the old page', () => {
  it('ends the transition right after the URL commits, not after the timeout', async () => {
    mocks.router.push.mockImplementation((url: string) => {
      // Next 15: the old page (and the component that called push) unmounts in the commit that writes the new URL.
      setTimeout(() => {
        void act(async () => { root.render(null); });
        window.history.pushState(null, '', url);
      }, 50);
    });
    const start = Date.now();
    router.push('/ads/new');
    await vi.advanceTimersByTimeAsync(0);
    expect(captured).toBe(0);
    await vi.advanceTimersByTimeAsync(120);
    expect(captured).not.toBe(0);
    expect(captured - start).toBeLessThan(200);
  });
});
