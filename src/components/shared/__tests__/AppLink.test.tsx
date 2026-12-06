import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  showConfirm: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  usePathname: () => '/ads',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/components/ui/Modal/Modal', () => ({ showConfirm: mocks.showConfirm }));
vi.mock('@/lib/pwa/view-transition', () => ({ runViewTransition: (navigate: () => void) => navigate() }));

import { AppLink } from '../AppLink';
import { useLeaveGuard } from '@/hooks/useLeaveGuard';
import { takeLeaveSentinel } from '@/lib/navigation/leave-guard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

function DirtyPage() {
  useLeaveGuard(true);
  return <AppLink href="/ads/new">neu</AppLink>;
}

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

function click(init: MouseEventInit = {}): { defaultPrevented: boolean } {
  const anchor = host.querySelector('a') as HTMLAnchorElement;
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  const seen = { defaultPrevented: false };
  // After React's handlers: note the outcome, then stop jsdom from attempting a real navigation.
  const observe = (e: Event) => { seen.defaultPrevented = e.defaultPrevented; e.preventDefault(); };
  document.addEventListener('click', observe, { once: true });
  act(() => { anchor.dispatchEvent(event); });
  return seen;
}

beforeEach(() => {
  Object.values(mocks.router).forEach((fn) => fn.mockReset());
  mocks.showConfirm.mockReset();
  takeLeaveSentinel();
  window.history.replaceState(null, '', '/ads');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('AppLink', () => {
  it('marks its anchor for the leave guard listener', async () => {
    await act(async () => { root.render(<AppLink href="/ads/new">neu</AppLink>); });
    expect(host.querySelector('a')?.hasAttribute('data-app-link')).toBe(true);
  });

  it('plain click uses transition router', async () => {
    await act(async () => { root.render(<AppLink href="/ads/new">neu</AppLink>); });
    const event = click();
    await flush();
    expect(event.defaultPrevented).toBe(true);
    expect(mocks.router.push).toHaveBeenCalledWith('/ads/new', undefined);
  });

  it('ctrl-click keeps default navigation', async () => {
    await act(async () => { root.render(<AppLink href="/ads/new">neu</AppLink>); });
    const event = click({ ctrlKey: true });
    await flush();
    expect(event.defaultPrevented).toBe(false);
    expect(mocks.router.push).not.toHaveBeenCalled();
  });

  it('target _blank keeps default navigation', async () => {
    await act(async () => { root.render(<AppLink href="/ads/new" target="_blank">neu</AppLink>); });
    const event = click();
    expect(event.defaultPrevented).toBe(false);
    expect(mocks.router.push).not.toHaveBeenCalled();
  });

  it('AppLink click on a dirty page asks once, not twice', async () => {
    mocks.showConfirm.mockResolvedValue(true);
    await act(async () => { root.render(<DirtyPage />); });
    click();
    await flush();
    await flush();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    // The dirty page's history sentinel makes the guarded router replace instead of push.
    expect(mocks.router.push.mock.calls.length + mocks.router.replace.mock.calls.length).toBe(1);
  });
});
