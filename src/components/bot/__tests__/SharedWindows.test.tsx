import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ToastProvider } from '@/components/ui/Toast/ToastProvider';
import { VncLoginModal } from '../VncLoginModal';
import { LogViewer } from '../LogViewer';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock('@/lib/api/client', () => ({ api: { get: vi.fn().mockResolvedValue({ output: 'a\nb' }), put: vi.fn() } }));
vi.mock('@/hooks/useVncLogin', () => ({ useVncLoginLoop: () => undefined }));
vi.mock('@/hooks/useWakeLock', () => ({ useWakeLock: () => undefined }));
vi.mock('@/hooks/useKleinanzeigenLoginReset', () => ({ useKleinanzeigenLoginReset: () => ({ pending: false, reset: vi.fn() }) }));
vi.mock('@/hooks/useAdminUsers', () => ({ useAdminUsers: () => ({ users: [] }) }));

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const dialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
const key = (k: string, init: KeyboardEventInit = {}) => act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...init })); });

describe('login window on the shared Modal', () => {
  const onClose = vi.fn();
  const show = () => act(async () => { root.render(<ToastProvider><VncLoginModal open onClose={onClose} token="t" /></ToastProvider>); });
  beforeEach(() => onClose.mockClear());

  it('is one named dialog; Escape and the × close it', async () => {
    await show();
    expect(dialogs()).toHaveLength(1);
    expect(dialogs()[0].getAttribute('aria-label')).toBe('Bei Kleinanzeigen anmelden');
    expect(dialogs()[0].getAttribute('aria-modal')).toBe('true');
    await key('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => { dialogs()[0].querySelector<HTMLButtonElement>('button[aria-label="Schließen"]')?.click(); });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('Escape leaves fullscreen first and only the next one closes', async () => {
    await show();
    await act(async () => { dialogs()[0].querySelector<HTMLButtonElement>('button[aria-label="Vollbild"]')?.click(); });
    expect(dialogs()[0].querySelector('button[aria-label="Vollbild"]')).toBeNull();
    await key('Escape');
    expect(onClose).not.toHaveBeenCalled();
    expect(dialogs()[0].querySelector('button[aria-label="Vollbild"]')).not.toBeNull();
    await key('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps Tab inside the window', async () => {
    await show();
    const buttons = [...dialogs()[0].querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')];
    const last = buttons[buttons.length - 1];
    last.focus();
    await key('Tab');
    expect(document.activeElement).toBe(buttons[0]);
    await key('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(last);
  });
});

describe('log viewer fullscreen on the shared Modal', () => {
  const show = async () => {
    await act(async () => { root.render(<ToastProvider><LogViewer /></ToastProvider>); });
    await act(async () => { host.querySelector<HTMLButtonElement>('button[aria-label="Vollbild"]')?.click(); });
  };

  it('opens as a dialog; Escape closes it', async () => {
    await show();
    expect(dialogs()).toHaveLength(1);
    expect(dialogs()[0].getAttribute('aria-label')).toBe('Bot-Log');
    await key('Escape');
    expect(dialogs()).toHaveLength(0);
  });

  it('closes with the toolbar × and keeps Tab inside', async () => {
    await show();
    const focusable = [...dialogs()[0].querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')];
    focusable[focusable.length - 1].focus();
    await key('Tab');
    expect(document.activeElement).toBe(focusable[0]);
    await act(async () => { dialogs()[0].querySelector<HTMLButtonElement>('button[aria-label="Schließen"]')?.click(); });
    expect(dialogs()).toHaveLength(0);
  });
});
