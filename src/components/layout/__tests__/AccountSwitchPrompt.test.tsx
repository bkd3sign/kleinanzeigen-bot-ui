import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get: mocks.get, post: mocks.post } }));

import { AccountSwitchPrompt } from '../AccountSwitchPrompt';
import { ToastProvider } from '@/components/ui';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
const text = () => document.body.textContent ?? '';
const buttons = (label: string) => [...document.querySelectorAll('button')].filter((b) => b.textContent === label) as HTMLButtonElement[];
const click = (el: Element | undefined) => act(async () => { el?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

async function render() {
  const queryClient = new QueryClient();
  await act(async () => {
    root.render(<QueryClientProvider client={queryClient}><ToastProvider><AccountSwitchPrompt /></ToastProvider></QueryClientProvider>);
  });
}

beforeEach(() => {
  mocks.get.mockReset().mockResolvedValue({ pending: true });
  mocks.post.mockReset().mockResolvedValue({ pending: false });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  document.body.replaceChildren();
});

describe('AccountSwitchPrompt', () => {
  it('asks nothing while the account is the stored one', async () => {
    mocks.get.mockResolvedValue({ pending: false });
    await render();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('offers „Fortsetzen“, „Neu beginnen“ and „Später“; „Fortsetzen“ keeps the history', async () => {
    await render();
    await vi.waitFor(() => expect(text()).toContain('Anderes Kleinanzeigen-Konto erkannt'));
    expect(buttons('Neu beginnen')).toHaveLength(1);
    expect(buttons('Später')).toHaveLength(1);
    await click(buttons('Fortsetzen')[0]);
    await vi.waitFor(() => expect(text()).toContain('Verlauf wird fortgesetzt'));
    expect(mocks.post).toHaveBeenCalledWith('/api/data/account', { choice: 'continue' });
  });

  it('„Später“ changes nothing and the question is not repeated in the same visit', async () => {
    await render();
    await vi.waitFor(() => expect(buttons('Später')).toHaveLength(1));
    await click(buttons('Später')[0]);
    expect(mocks.post).not.toHaveBeenCalled();
    expect(text()).not.toContain('Verlauf wird fortgesetzt');
  });

  it('„Neu beginnen“ deletes the history only after a second confirmation', async () => {
    await render();
    await vi.waitFor(() => expect(buttons('Neu beginnen')).toHaveLength(1));
    await click(buttons('Neu beginnen')[0]);
    await vi.waitFor(() => expect(text()).toContain('Der bisherige Verlauf (Tageswerte'));
    expect(mocks.post).not.toHaveBeenCalled();
    await click(buttons('Neu beginnen').at(-1));
    await vi.waitFor(() => expect(text()).toContain('Neuer Verlauf begonnen'));
    expect(mocks.post).toHaveBeenCalledWith('/api/data/account', { choice: 'restart' });
  });

  it('backing out of the second question deletes nothing', async () => {
    await render();
    await vi.waitFor(() => expect(buttons('Neu beginnen')).toHaveLength(1));
    await click(buttons('Neu beginnen')[0]);
    await vi.waitFor(() => expect(buttons('Abbrechen')).toHaveLength(1));
    await click(buttons('Abbrechen')[0]);
    expect(mocks.post).not.toHaveBeenCalled();
  });
});
