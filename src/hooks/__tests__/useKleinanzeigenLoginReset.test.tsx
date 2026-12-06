import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { post, toast, confirm } = vi.hoisted(() => ({ post: vi.fn(), toast: vi.fn(), confirm: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { post } }));
vi.mock('@/components/ui', () => ({ useToast: () => ({ toast }), showConfirm: confirm }));

import { useKleinanzeigenLoginReset, type KleinanzeigenLoginReset } from '../useKleinanzeigenLoginReset';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let client: QueryClient;
let latest: KleinanzeigenLoginReset;

function Probe() {
  latest = useKleinanzeigenLoginReset();
  return null;
}

beforeEach(async () => {
  for (const m of [post, toast, confirm]) m.mockReset();
  client = new QueryClient();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('useKleinanzeigenLoginReset', () => {
  it('asks first and does nothing when the user cancels', async () => {
    confirm.mockResolvedValue(false);
    await act(async () => { await latest.reset({ restart: false }); });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0][0]).toBe('Kleinanzeigen-Login zurücksetzen?');
    expect(post).not.toHaveBeenCalled();
  });

  it('resets, refreshes the login views and tells the user what happens next', async () => {
    confirm.mockResolvedValue(true);
    post.mockResolvedValue({ ok: true });
    const spy = vi.spyOn(client, 'invalidateQueries');
    await act(async () => { await latest.reset({ restart: false }); });
    expect(post).toHaveBeenCalledWith('/api/bot/login-reset', { restart: false });
    const keys = spy.mock.calls.map((c) => (c[0] as { queryKey: string[] }).queryKey[0]);
    expect(keys).toEqual(expect.arrayContaining(['vnc-status', 'messaging-status', 'responder-status']));
    expect(toast).toHaveBeenCalledWith('success', expect.stringContaining('zurückgesetzt'));
  });

  it('restarts the login window when asked to', async () => {
    confirm.mockResolvedValue(true);
    post.mockResolvedValue({ ok: true, token: 't' });
    await act(async () => { await latest.reset({ restart: true }); });
    expect(post).toHaveBeenCalledWith('/api/bot/login-reset', { restart: true });
  });

  it('shows the server reason (e.g. a running bot job) as an error and resolves false', async () => {
    confirm.mockResolvedValue(true);
    post.mockRejectedValue(new Error('Ein Bot-Lauf ist aktiv — bitte warten'));
    let ok: boolean | undefined;
    await act(async () => { ok = await latest.reset({ restart: false }); });
    expect(ok).toBe(false);
    expect(toast).toHaveBeenCalledWith('error', 'Ein Bot-Lauf ist aktiv — bitte warten');
    expect(latest.pending).toBe(false);
  });
});
