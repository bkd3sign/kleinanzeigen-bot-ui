import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({ query: {} as { data?: unknown; isLoading: boolean; isError: boolean } }));
vi.mock('@/hooks/useMessages', () => ({ useKaProfile: () => mocks.query }));

import { KaProfile } from '../KaProfile';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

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

const show = async (query: { data?: unknown; isLoading?: boolean; isError?: boolean }) => {
  mocks.query = { isLoading: false, isError: false, ...query };
  await act(async () => { root.render(<KaProfile />); });
};
const text = () => host.textContent ?? '';
const failedTitle = () => host.querySelector('strong[class*="failed"]');

describe('KaProfile states', () => {
  it('loading: a spinner and no sample', async () => {
    await show({ isLoading: true });
    expect(text()).not.toContain('Beispiel');
    expect(host.querySelector('[role="status"]')).not.toBeNull();
  });

  it('failed read: the sample under the warning „Konto nicht geladen“', async () => {
    await show({ isError: true });
    expect(text()).toContain('Beispiel');
    expect(failedTitle()?.textContent).toBe('Konto nicht geladen');
    expect(text()).toContain('Dein Konto bei Kleinanzeigen konnte nicht geladen werden.');
    expect(host.querySelector('[aria-hidden="true"][inert]')).not.toBeNull();
  });

  it('answer without a single figure: the sample under its own, calm message', async () => {
    await show({ data: { badges: [], fetchedAt: '2026-12-18T10:00:00Z' } });
    expect(text()).toContain('Noch keine Konto-Daten');
    expect(failedTitle()).toBeNull();
  });

  it('data: the real card, no sample', async () => {
    await show({ data: { totalAds: 3, onlineAds: 2, badges: [], fetchedAt: '2026-12-18T10:00:00Z' } });
    expect(text()).not.toContain('Beispiel');
    expect(host.querySelector('[inert]')).toBeNull();
  });
});
