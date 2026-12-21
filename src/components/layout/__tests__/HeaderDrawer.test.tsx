import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  logout: vi.fn(),
  apiGet: vi.fn(),
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, usePathname: () => '/dashboard' }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { role: 'admin', email: 'a@b.de', display_name: 'Admin' }, logout: mocks.logout }) }));
vi.mock('@/hooks/useMessages', () => ({ useUnreadCount: () => ({ data: undefined }) }));
vi.mock('@/lib/api/client', () => ({ api: { get: mocks.apiGet, post: vi.fn(async () => ({})) } }));
vi.mock('@/components/ui', async (importOriginal) => ({ ...(await importOriginal<object>()), useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/contexts/AboutModalContext', () => ({ useAboutModal: () => ({ openAbout: vi.fn() }) }));
vi.mock('@/components/bot/DownloadModal', () => ({ DownloadModal: () => null }));
vi.mock('@/components/bot/BotCommandsModal', () => ({ BotCommandsModal: ({ open }: { open: boolean }) => (open ? <div data-testid="bot-commands" /> : null) }));
vi.mock('@/components/ads/CreateAdModal', () => ({ CreateAdModal: () => null }));
vi.mock('@/components/messages/ResponderModePill', () => ({ ResponderModePill: () => null }));
vi.mock('@/hooks/useThemeToggle', () => ({ useThemeToggle: () => ({ theme: 'light', next: 'dark', animating: false, toggle: vi.fn(), set: vi.fn() }) }));

import { Header, DRAWER_TAP_LOCK_MS } from '../Header';
import { TOGGLE_MENU_EVENT } from '@/lib/navigation/tabs';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

const backdrop = () => document.body.querySelector('[class*="menuBackdrop"]');
// The drawer is portaled to <body> on phones
const dialog = () => document.body.querySelector('[role="dialog"]');
const toggle = () => act(async () => { window.dispatchEvent(new Event(TOGGLE_MENU_EVENT)); });

/** A finger or mouse click (detail 1); `.click()` alone counts as a keyboard activation (detail 0). */
const tap = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
const byText = (label: string) => Array.from(document.body.querySelectorAll<HTMLElement>('button, a')).find((n) => n.textContent?.trim() === label)!;

let phone = true;
let breakpointListeners: Array<() => void> = [];

/** The window crosses the phone breakpoint: the media query flips and its listeners run. */
const resize = (toPhone: boolean) => act(async () => {
  phone = toPhone;
  if (toPhone) document.documentElement.dataset.tabbar = 'true';
  else delete document.documentElement.dataset.tabbar;
  breakpointListeners.forEach((fn) => fn());
});

beforeEach(async () => {
  phone = true;
  breakpointListeners = [];
  vi.useFakeTimers();
  mocks.logout.mockReset();
  mocks.logout.mockResolvedValue(true);
  mocks.apiGet.mockReset();
  mocks.apiGet.mockResolvedValue({});
  mocks.router.push.mockReset();
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    get matches() { return query === '(max-width: 560px)' && phone; },
    media: query,
    addEventListener: (_: string, fn: () => void) => { breakpointListeners.push(fn); },
    removeEventListener: (_: string, fn: () => void) => { breakpointListeners = breakpointListeners.filter((l) => l !== fn); },
  })) as unknown as typeof window.matchMedia;
  document.documentElement.dataset.tabbar = 'true';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<Header />); });
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => { root.unmount(); });
  host.remove();
  delete document.documentElement.dataset.tabbar;
  // @ts-expect-error restore the jsdom default (no matchMedia)
  delete window.matchMedia;
});

describe('Header menu as the phone drawer', () => {
  it('opens from the tab bar with a backdrop behind it and toggles closed again', async () => {
    expect(backdrop()).toBeNull();
    await toggle();
    expect(backdrop()).not.toBeNull();
    expect(dialog()).not.toBeNull();
    await toggle();
    expect(backdrop()).toBeNull();
  });

  it('a tap on the backdrop closes the drawer', async () => {
    await toggle();
    await act(async () => { vi.advanceTimersByTime(DRAWER_TAP_LOCK_MS); });
    await tap(backdrop()!);
    expect(backdrop()).toBeNull();
    expect(dialog()).toBeNull();
  });

  it('ignores taps for a moment after opening: „Abmelden“ does nothing, then works', async () => {
    await toggle();
    await tap(byText('Abmelden'));
    expect(mocks.logout).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
    await act(async () => { vi.advanceTimersByTime(DRAWER_TAP_LOCK_MS); });
    await tap(byText('Abmelden'));
    expect(mocks.logout).toHaveBeenCalledTimes(1);
  });

  it('does not navigate from a row during the lock, and does afterwards', async () => {
    await toggle();
    await tap(byText('Profil'));
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(dialog()).not.toBeNull();
    await act(async () => { vi.advanceTimersByTime(DRAWER_TAP_LOCK_MS); });
    await tap(byText('Profil'));
    expect(mocks.router.push).toHaveBeenCalledTimes(1);
    expect(String(mocks.router.push.mock.calls[0][0])).toBe('/account');
  });

  it('a tap on the backdrop during the lock does not close the drawer', async () => {
    await toggle();
    await tap(backdrop()!);
    expect(dialog()).not.toBeNull();
    expect(backdrop()).not.toBeNull();
    await act(async () => { vi.advanceTimersByTime(DRAWER_TAP_LOCK_MS); });
    await tap(backdrop()!);
    expect(backdrop()).toBeNull();
  });

  it('keyboard activation and Escape work during the lock', async () => {
    await toggle();
    await act(async () => { byText('Profil').click(); }); // detail 0: Enter/Space on the focused row
    expect(mocks.router.push).toHaveBeenCalled();
    await toggle();
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(dialog()).toBeNull();
  });

  it('keeps the Bot-Befehle dialog open and loads the config once when the window crosses the breakpoint', async () => {
    await act(async () => { vi.advanceTimersByTime(DRAWER_TAP_LOCK_MS); });
    await toggle();
    await act(async () => { vi.advanceTimersByTime(DRAWER_TAP_LOCK_MS); });
    await tap(byText('Bot-Befehle'));
    expect(document.body.querySelector('[data-testid="bot-commands"]')).not.toBeNull();
    await resize(false);
    expect(document.body.querySelector('[data-testid="bot-commands"]')).not.toBeNull();
    await resize(true);
    expect(document.body.querySelector('[data-testid="bot-commands"]')).not.toBeNull();
    expect(mocks.apiGet.mock.calls.filter(([url]) => url === '/api/system/config')).toHaveLength(1);
  });

  it('the real tab bar button closes the open drawer', async () => {
    const tabButton = document.createElement('button');
    tabButton.setAttribute('data-menu-toggle', '');
    tabButton.addEventListener('click', () => window.dispatchEvent(new Event(TOGGLE_MENU_EVENT)));
    document.body.appendChild(tabButton);
    await tap(tabButton);
    await act(async () => { vi.advanceTimersByTime(DRAWER_TAP_LOCK_MS); });
    expect(dialog()).not.toBeNull();
    await tap(tabButton);
    expect(dialog()).toBeNull();
    expect(backdrop()).toBeNull();
    tabButton.remove();
  });

  it('widening the window with the drawer open closes it: no backdrop, no stray dropdown', async () => {
    await toggle();
    expect(dialog()).not.toBeNull();
    await resize(false);
    expect(backdrop()).toBeNull();
    expect(dialog()).toBeNull();
    expect(document.body.textContent).not.toContain('Betrieb');
  });

  it('narrowing the window with the desktop dropdown open shows neither a dropdown nor an empty drawer', async () => {
    await resize(false);
    await act(async () => { document.body.querySelector<HTMLButtonElement>('button[title="Profil"]')!.click(); });
    expect(document.body.textContent).toContain('Betrieb');
    await resize(true);
    expect(document.body.textContent).not.toContain('Betrieb');
    expect(backdrop()).toBeNull();
    // and the drawer still opens normally afterwards, with its content
    await toggle();
    expect(dialog()?.textContent).toContain('Betrieb');
  });

  it('the ✕ button closes the drawer and its backdrop', async () => {
    await toggle();
    await act(async () => { vi.advanceTimersByTime(DRAWER_TAP_LOCK_MS); });
    await tap(document.body.querySelector('button[aria-label="Menü schließen"]')!);
    expect(backdrop()).toBeNull();
    expect(dialog()).toBeNull();
  });
});
