import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  showConfirm: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }));
vi.mock('@/components/ui/Modal/Modal', () => ({ showConfirm: mocks.showConfirm }));

import { useGuardedRouter } from '../useGuardedRouter';
import { registerLeaveGuard, setLeaveSentinel, takeLeaveSentinel, isLeaveGuardDirty } from '@/lib/navigation/leave-guard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let router: AppRouterInstance;

function Probe() {
  router = useGuardedRouter();
  return null;
}

const flush = () => act(async () => { await Promise.resolve(); });

beforeEach(async () => {
  Object.values(mocks.router).forEach((fn) => fn.mockReset());
  mocks.showConfirm.mockReset();
  takeLeaveSentinel();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<Probe />); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('useGuardedRouter', () => {
  it('navigates at once while nothing is dirty', () => {
    router.push('/ads');
    router.replace('/login');
    expect(mocks.router.push).toHaveBeenCalledWith('/ads');
    expect(mocks.router.replace).toHaveBeenCalledWith('/login');
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });

  it('push asks while dirty and does not navigate on cancel', async () => {
    const off = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValue(false);
    router.push('/ads');
    await flush();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    expect(mocks.router.push).not.toHaveBeenCalled();
    off();
  });

  it('push navigates after „Verwerfen“', async () => {
    const off = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValue(true);
    router.push('/ads');
    await flush();
    expect(mocks.router.push).toHaveBeenCalledWith('/ads');
    off();
  });

  it('replace asks too, refresh/back/forward/prefetch pass through', async () => {
    const off = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValue(false);
    router.replace('/login');
    await flush();
    expect(mocks.router.replace).not.toHaveBeenCalled();
    router.refresh();
    router.back();
    router.forward();
    router.prefetch('/ads');
    expect(mocks.router.refresh).toHaveBeenCalled();
    expect(mocks.router.back).toHaveBeenCalled();
    expect(mocks.router.forward).toHaveBeenCalled();
    expect(mocks.router.prefetch).toHaveBeenCalledWith('/ads');
    off();
  });

  it('replaces the sentinel entry instead of stacking a second one on it', () => {
    setLeaveSentinel(true);
    router.push('/ads', { scroll: false });
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(mocks.router.replace).toHaveBeenCalledWith('/ads', { scroll: false });
    expect(takeLeaveSentinel()).toBe(false);
  });

  it('a push to the page we are on neither asks nor releases the guard', async () => {
    window.history.replaceState(null, '', '/ads/new');
    const off = registerLeaveGuard(() => true);
    router.push('/ads/new');
    await flush();
    expect(mocks.showConfirm).not.toHaveBeenCalled();
    expect(isLeaveGuardDirty()).toBe(true);
    off();
  });

  it('„Verwerfen“ on a push that keeps the page mounted (other query) re-arms the guard', async () => {
    window.history.replaceState(null, '', '/ads/new');
    const off = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValue(true);
    router.push('/ads/new?from=ai');
    await flush();
    expect(mocks.router.push).toHaveBeenCalledWith('/ads/new?from=ai');
    expect(isLeaveGuardDirty()).toBe(true);
    off();
  });

  it('„Verwerfen“ on a push to another page leaves the guard released', async () => {
    window.history.replaceState(null, '', '/ads/new');
    const off = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValue(true);
    router.push('/ads');
    await flush();
    expect(isLeaveGuardDirty()).toBe(false);
    off();
  });
});
