import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  showConfirm: vi.fn(),
  runViewTransition: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('@/components/ui/Modal/Modal', () => ({ showConfirm: mocks.showConfirm }));
vi.mock('@/lib/pwa/view-transition', () => ({
  runViewTransition: (navigate: () => void, isDone: () => boolean, timeoutMs?: number) => {
    mocks.runViewTransition(navigate, isDone, timeoutMs);
    navigate();
  },
}));

import { useTransitionRouter } from '../useTransitionRouter';
import { registerLeaveGuard, setLeaveSentinel, takeLeaveSentinel } from '@/lib/navigation/leave-guard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let router: AppRouterInstance;

function Probe() {
  router = useTransitionRouter();
  return null;
}

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

beforeEach(async () => {
  Object.values(mocks.router).forEach((fn) => fn.mockReset());
  mocks.showConfirm.mockReset();
  mocks.runViewTransition.mockReset();
  takeLeaveSentinel();
  setLeaveSentinel(false);
  window.history.replaceState(null, '', '/ads');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<Probe />); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('useTransitionRouter', () => {
  it('API-compatible with useRouter (all methods present and forwarded)', async () => {
    for (const key of ['push', 'replace', 'back', 'forward', 'refresh', 'prefetch'] as const) {
      expect(typeof router[key]).toBe('function');
    }
    router.back();
    router.forward();
    router.refresh();
    router.prefetch('/ads/new');
    expect(mocks.router.back).toHaveBeenCalledTimes(1);
    expect(mocks.router.forward).toHaveBeenCalledTimes(1);
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.router.prefetch).toHaveBeenCalledWith('/ads/new');
    expect(mocks.runViewTransition).not.toHaveBeenCalled();
  });

  it('push with new path starts a transition', async () => {
    router.push('/ads/new');
    await flush();
    expect(mocks.runViewTransition).toHaveBeenCalledTimes(1);
    expect(mocks.router.push).toHaveBeenCalledWith('/ads/new');
    // Done once the URL has left the starting page.
    const isDone = mocks.runViewTransition.mock.calls[0][1] as () => boolean;
    expect(isDone()).toBe(false);
    window.history.replaceState(null, '', '/ads/new');
    expect(isDone()).toBe(true);
  });

  it('replace goes through the transition too', async () => {
    router.replace('/dashboard');
    await flush();
    expect(mocks.runViewTransition).toHaveBeenCalledTimes(1);
    expect(mocks.router.replace).toHaveBeenCalledWith('/dashboard');
  });

  it('push to current path skips transition', async () => {
    router.replace('/ads?status=active');
    await flush();
    expect(mocks.runViewTransition).not.toHaveBeenCalled();
    expect(mocks.router.replace).toHaveBeenCalledWith('/ads?status=active');
  });

  it('push asks while a leave guard is dirty and skips the transition on cancel', async () => {
    const unregister = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValue(false);
    router.push('/ads/new');
    await flush();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    expect(mocks.runViewTransition).not.toHaveBeenCalled();
    expect(mocks.router.push).not.toHaveBeenCalled();
    unregister();
  });

  it('push after „Verwerfen“ asks once and then transitions', async () => {
    const unregister = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValue(true);
    router.push('/ads/new');
    await flush();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    expect(mocks.runViewTransition).toHaveBeenCalledTimes(1);
    expect(mocks.router.push).toHaveBeenCalledWith('/ads/new');
    unregister();
  });
});
