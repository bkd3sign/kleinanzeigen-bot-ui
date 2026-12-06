import { describe, it, expect, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }), usePathname: () => '/ads' }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { role: 'admin', email: 'a@b.de', display_name: 'Admin' }, logout: vi.fn() }) }));
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(async () => ({})), post: vi.fn(async () => ({})) } }));
vi.mock('@/components/ui', async (importOriginal) => ({ ...(await importOriginal<object>()), useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/contexts/AboutModalContext', () => ({ useAboutModal: () => ({ openAbout: vi.fn() }) }));
vi.mock('@/components/bot/DownloadModal', () => ({ DownloadModal: () => null }));
vi.mock('@/components/bot/BotCommandsModal', () => ({ BotCommandsModal: () => null }));
vi.mock('@/hooks/useThemeToggle', () => ({ useThemeToggle: () => ({ theme: 'light', next: 'dark', animating: false, toggle: vi.fn() }) }));

import { ProfileMenu } from '../ProfileMenu';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('ProfileMenu reload row', () => {
  it('sits in the „Betrieb“ section and reloads the page data', async () => {
    const onReload = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => { root.render(<ProfileMenu onReload={onReload} />); });
    await act(async () => { host.querySelector<HTMLButtonElement>('button')!.click(); });

    const text = host.textContent ?? '';
    const reloadAt = text.indexOf('Neu laden');
    expect(reloadAt).toBeGreaterThan(text.indexOf('Betrieb'));
    expect(reloadAt).toBeLessThan(text.indexOf('Konto'));
    await act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Neu laden')!.click(); });
    expect(onReload).toHaveBeenCalledTimes(1);

    await act(async () => { root.unmount(); });
    host.remove();
  });
});
