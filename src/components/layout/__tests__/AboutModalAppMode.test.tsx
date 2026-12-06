import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  device: { installed: false, secure: true } as { installed: boolean; secure: boolean },
}));
vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn(async () => ({ output: 'bot 1' })), post: vi.fn() } }));
vi.mock('next/link', () => ({
  default: ({ href, children, onClick, ...rest }: { href: string; children: React.ReactNode; onClick?: () => void }) => (
    <a href={href} onClick={(e) => { e.preventDefault(); onClick?.(); }} {...rest}>{children}</a>
  ),
}));
vi.mock('@/lib/pwa/install-prompt', () => ({ useDeviceInstall: () => mocks.device }));
vi.mock('@/components/bot/JobOutputModal', () => ({ JobOutputModal: () => null }));

import { AboutModal } from '../AboutModal';
import { ToastProvider } from '@/components/ui';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  mocks.device = { installed: false, secure: true };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

async function render(onClose = vi.fn()) {
  await act(async () => { root.render(<ToastProvider><AboutModal open onClose={onClose} /></ToastProvider>); });
  await act(async () => { await Promise.resolve(); });
  return onClose;
}

const text = () => document.body.textContent ?? '';
const link = () => [...document.querySelectorAll('a')].find((a) => a.textContent === 'Funktionen auf diesem Gerät');

describe('about modal app mode', () => {
  it('shows the app mode and links to the feature list in the account settings', async () => {
    const onClose = await render();
    expect(text()).toContain('App-Modus: Browser');
    expect(link()?.getAttribute('href')).toBe('/account#app-auf-diesem-geraet');
    await act(async () => { link()!.click(); });
    expect(onClose).toHaveBeenCalled();
  });

  it('says Installiert for the installed app and HTTPS fehlt on plain HTTP', async () => {
    mocks.device = { installed: true, secure: true };
    await render();
    expect(text()).toContain('App-Modus: Installiert');

    mocks.device = { installed: false, secure: false };
    await render();
    expect(text()).toContain('App-Modus: HTTPS fehlt');
  });
});
