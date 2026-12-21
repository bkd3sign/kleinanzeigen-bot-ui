import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  pathname: '/dashboard',
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  logout: vi.fn(),
  setTheme: vi.fn(),
  theme: 'light',
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, usePathname: () => mocks.pathname }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { role: 'admin', email: 'a@b.de', display_name: 'Admin' }, logout: mocks.logout }) }));
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(async () => ({})), post: vi.fn(async () => ({})) } }));
vi.mock('@/components/ui', async (importOriginal) => ({ ...(await importOriginal<object>()), useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/contexts/AboutModalContext', () => ({ useAboutModal: () => ({ openAbout: vi.fn() }) }));
vi.mock('@/components/bot/DownloadModal', () => ({ DownloadModal: () => null }));
vi.mock('@/components/bot/BotCommandsModal', () => ({ BotCommandsModal: () => null }));
vi.mock('@/hooks/useThemeToggle', () => ({
  useThemeToggle: () => ({ theme: mocks.theme, next: 'dark', animating: false, toggle: vi.fn(), set: mocks.setTheme }),
}));

import { ProfileMenu } from '../ProfileMenu';
import { CLOSE_MENU_EVENT, TOGGLE_MENU_EVENT } from '@/lib/navigation/tabs';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let tab: HTMLButtonElement;
const onClose = vi.fn();

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const dialog = () => host.querySelector<HTMLElement>('[role="dialog"]');
const button = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label)!;
const openFromTabBar = () => act(async () => { window.dispatchEvent(new Event(TOGGLE_MENU_EVENT)); });

beforeEach(async () => {
  mocks.pathname = '/dashboard';
  mocks.theme = 'light';
  mocks.logout.mockReset();
  mocks.logout.mockResolvedValue(true);
  mocks.setTheme.mockReset();
  onClose.mockReset();
  tab = document.createElement('button');
  tab.setAttribute('data-menu-toggle', '');
  document.body.appendChild(tab);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<ProfileMenu onClose={onClose} drawer />); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  tab.remove();
});

describe('ProfileMenu as the phone drawer', () => {
  it('opens from the tab bar as a labelled modal dialog and focuses its close button', async () => {
    expect(dialog()).toBeNull();
    await openFromTabBar();
    const el = dialog()!;
    expect(el.getAttribute('aria-modal')).toBe('true');
    expect(el.getAttribute('aria-label')).toBe('System');
    expect(document.activeElement).toBe(button('Menü schließen'));
  });

  it('closes with the ✕ button, tells the header and hands the focus back to the System tab', async () => {
    await openFromTabBar();
    await act(async () => { button('Menü schließen').click(); });
    expect(dialog()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(tab);
  });

  it('closes with Escape', async () => {
    await openFromTabBar();
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(dialog()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps Tab inside the open drawer and locks the page scroll until it closes', async () => {
    await openFromTabBar();
    expect(document.body.style.overflow).toBe('hidden');
    const last = button('Abmelden');
    last.focus();
    const tabKey = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    await act(async () => { document.dispatchEvent(tabKey); });
    expect(tabKey.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button('Menü schließen'));
    await act(async () => { button('Menü schließen').click(); });
    expect(document.body.style.overflow).toBe('');
  });

  it('shows the drawer content whenever the header menu is open, even if the menu itself never opened', async () => {
    await act(async () => { root.render(<ProfileMenu onClose={onClose} drawer drawerOpen />); });
    expect(dialog()?.textContent).toContain('Betrieb');
  });

  it('hands the Bot-Befehle and Live Backup rows to the header', async () => {
    const onBotCommands = vi.fn();
    const onDownload = vi.fn();
    await act(async () => { root.render(<ProfileMenu onClose={onClose} drawer onBotCommands={onBotCommands} onDownload={onDownload} />); });
    await openFromTabBar();
    await act(async () => { button('Bot-Befehle').click(); });
    expect(onBotCommands).toHaveBeenCalledTimes(1);
    await openFromTabBar();
    await act(async () => { button('Live Backup').click(); });
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it('closes when the header folds it from outside (swipe)', async () => {
    await openFromTabBar();
    await act(async () => { window.dispatchEvent(new Event(CLOSE_MENU_EVENT)); });
    expect(dialog()).toBeNull();
  });

  it('marks only the row of the current page', async () => {
    mocks.pathname = '/automation';
    await act(async () => { root.render(<ProfileMenu onClose={onClose} drawer />); });
    await openFromTabBar();
    const current = Array.from(host.querySelectorAll('[aria-current="page"]'));
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toContain('Automatisierung');
  });

  it('marks no row on a page the menu does not list', async () => {
    await openFromTabBar();
    expect(host.querySelector('[aria-current="page"]')).toBeNull();
  });

  it('shows the three theme choices, the chosen one pressed, and sets the clicked one', async () => {
    mocks.theme = 'dark';
    await act(async () => { root.render(<ProfileMenu onClose={onClose} drawer />); });
    await openFromTabBar();
    const group = host.querySelector('[role="group"][aria-label="Darstellung"]')!;
    const choices = Array.from(group.querySelectorAll('button'));
    expect(choices.map((b) => b.textContent?.trim())).toEqual(['Hell', 'Dunkel', 'Auto']);
    expect(choices.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    await act(async () => { choices[2].click(); });
    expect(mocks.setTheme).toHaveBeenCalledWith('system', choices[2]);
  });

  it('logs out from the footer button, once', async () => {
    await openFromTabBar();
    expect(Array.from(host.querySelectorAll('button')).filter((b) => b.textContent?.trim() === 'Abmelden')).toHaveLength(1);
    await act(async () => { button('Abmelden').click(); });
    await flush();
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    expect(mocks.router.replace).toHaveBeenCalledWith('/login');
  });

  it('keeps the menu a plain popover outside the drawer layout: no dialog, logout stays a row', async () => {
    await act(async () => { root.render(<ProfileMenu onClose={onClose} />); });
    await openFromTabBar();
    expect(dialog()).toBeNull();
    expect(host.querySelector('[role="group"][aria-label="Darstellung"]')).toBeNull();
    expect(button('Abmelden')).toBeTruthy();
  });
});
