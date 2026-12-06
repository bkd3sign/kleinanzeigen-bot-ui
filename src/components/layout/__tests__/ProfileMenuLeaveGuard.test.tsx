import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  showConfirm: vi.fn(),
  logout: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, usePathname: () => '/ads' }));
vi.mock('@/components/ui/Modal/Modal', async (importOriginal) => ({ ...(await importOriginal<object>()), showConfirm: mocks.showConfirm }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { role: 'admin', email: 'a@b.de', display_name: 'Admin' }, logout: mocks.logout }) }));
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(async () => ({})), post: vi.fn(async () => ({})) } }));
vi.mock('@/components/ui', async (importOriginal) => ({ ...(await importOriginal<object>()), useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/contexts/AboutModalContext', () => ({ useAboutModal: () => ({ openAbout: vi.fn() }) }));
vi.mock('@/components/bot/DownloadModal', () => ({ DownloadModal: () => null }));
vi.mock('@/components/bot/BotCommandsModal', () => ({ BotCommandsModal: () => null }));
vi.mock('@/hooks/useThemeToggle', () => ({ useThemeToggle: () => ({ theme: 'light', next: 'dark', animating: false, toggle: vi.fn() }) }));

import { ProfileMenu } from '../ProfileMenu';
import { confirmLeave, registerLeaveGuard, takeLeaveSentinel } from '@/lib/navigation/leave-guard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let unregister: (() => void) | null = null;

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

async function openMenu() {
  await act(async () => { host.querySelector<HTMLButtonElement>('button')!.click(); });
}

const menuItem = (label: string) => Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === label)!;

beforeEach(async () => {
  Object.values(mocks.router).forEach((fn) => fn.mockReset());
  mocks.logout.mockReset();
  mocks.logout.mockResolvedValue(true);
  mocks.showConfirm.mockReset();
  takeLeaveSentinel();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<ProfileMenu />); });
  await openMenu();
});

afterEach(async () => {
  unregister?.();
  unregister = null;
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('ProfileMenu with unsaved input on the page', () => {
  it('logs out without a prompt while nothing is dirty', async () => {
    await act(async () => { menuItem('Abmelden').click(); });
    await flush();
    expect(mocks.showConfirm).not.toHaveBeenCalled();
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    expect(mocks.router.replace).toHaveBeenCalledWith('/login');
  });

  it('Abmelden asks while dirty and stays signed in on „Weiterbearbeiten“', async () => {
    unregister = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValue(false);
    await act(async () => { menuItem('Abmelden').click(); });
    await flush();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    expect(mocks.logout).not.toHaveBeenCalled();
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });

  it('Abmelden logs out after „Verwerfen“, asking only once', async () => {
    unregister = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValue(true);
    await act(async () => { menuItem('Abmelden').click(); });
    await flush();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    expect(mocks.router.replace).toHaveBeenCalledWith('/login');
  });

  it('shows „Wird abgemeldet …“ while the logout cleanup runs', async () => {
    let finish!: (ok: boolean) => void;
    mocks.logout.mockImplementation(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    await act(async () => { menuItem('Abmelden').click(); });
    await flush();
    expect(host.textContent).toContain('Wird abgemeldet …');
    expect(mocks.router.replace).not.toHaveBeenCalled();
    await act(async () => { finish(true); });
    expect(mocks.router.replace).toHaveBeenCalledWith('/login');
  });

  it('stays on the page when logout is kept by another guard', async () => {
    mocks.logout.mockResolvedValue(false);
    await act(async () => { menuItem('Abmelden').click(); });
    await flush();
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });

  it('after „Verwerfen“ and a kept logout the page is guarded again (the input is still on screen)', async () => {
    unregister = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValue(true);
    mocks.logout.mockResolvedValue(false); // e.g. „Abbrechen“ in the offline-drafts question
    await act(async () => { menuItem('Abmelden').click(); });
    await flush();
    expect(mocks.router.replace).not.toHaveBeenCalled();
    mocks.showConfirm.mockClear();
    mocks.showConfirm.mockResolvedValue(false);
    await act(async () => { await confirmLeave(); });
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
  });

  it('the „Wird abgemeldet …“ feedback survives clicks outside the menu (the dialogs of the run) and a second run never starts', async () => {
    let finish!: (ok: boolean) => void;
    mocks.logout.mockImplementation(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    await act(async () => { menuItem('Abmelden').click(); });
    await flush();
    // A click inside a dialog (outside the menu's DOM) closes nothing while the run is under way.
    await act(async () => { document.body.click(); });
    expect(host.textContent).toContain('Wird abgemeldet …');
    await act(async () => { host.querySelector<HTMLButtonElement>('button[disabled]')?.click(); });
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    await act(async () => { finish(false); });
    expect(host.textContent).not.toContain('Wird abgemeldet …');
  });

  it('Verwaltung asks while dirty and does not navigate on cancel', async () => {
    unregister = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValue(false);
    await act(async () => { menuItem('Verwaltung').click(); });
    await flush();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    expect(mocks.router.push).not.toHaveBeenCalled();
  });

  it('Verwaltung navigates after „Verwerfen“', async () => {
    unregister = registerLeaveGuard(() => true);
    mocks.showConfirm.mockResolvedValue(true);
    await act(async () => { menuItem('Verwaltung').click(); });
    await flush();
    expect(mocks.router.push).toHaveBeenCalledWith('/admin');
  });
});
