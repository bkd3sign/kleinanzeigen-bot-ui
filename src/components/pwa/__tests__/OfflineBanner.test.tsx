import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { OfflineBanner } from '../OfflineBanner';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value });
}

async function go(online: boolean) {
  setOnline(online);
  await act(async () => { window.dispatchEvent(new Event(online ? 'online' : 'offline')); });
}

beforeEach(async () => {
  setOnline(true);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<OfflineBanner />); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
});

describe('OfflineBanner', () => {
  it('shows when offline, hides when online', async () => {
    expect(host.textContent).toBe('');
    await go(false);
    expect(host.textContent).toBe('Keine Verbindung – Offline-Entwurf anlegen');
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/offline-draft');
    await go(true);
    expect(host.textContent).toBe('');
  });

  it('shows at once when the page opens without a connection', async () => {
    await act(async () => { root.unmount(); });
    setOnline(false);
    root = createRoot(host);
    await act(async () => { root.render(<OfflineBanner />); });
    expect(host.textContent).toContain('Keine Verbindung');
  });
});
