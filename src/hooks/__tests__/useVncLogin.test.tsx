import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';

const { get, post, del, toast } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), del: vi.fn(), toast: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get, post, delete: del } }));
vi.mock('@/components/ui', () => ({ useToast: () => ({ toast }) }));

import { useVncLogin, type UseVncLogin } from '../useVncLogin';
import { MESSAGES_VIEW_META } from '@/lib/messaging/status-view';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let client: QueryClient;
let latest: UseVncLogin;
const onLoginSuccess = vi.fn();
const messagingStatus = vi.fn();

function Probe() {
  latest = useVncLogin(onLoginSuccess);
  return null;
}

/** The Nachrichten page: a mounted view of the messaging status. */
function MessagingView() {
  useQuery({ queryKey: ['messaging-status'], queryFn: () => messagingStatus(), staleTime: Infinity, meta: MESSAGES_VIEW_META });
  return null;
}

/** The global MfaOverlay: observes the same status on every page, without showing messages. */
function MfaObserver() {
  useQuery({ queryKey: ['messaging-status'], queryFn: () => messagingStatus(), staleTime: Infinity });
  return null;
}

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const mount = async (withMessagingView = true, withMfaOverlay = false) => {
  await act(async () => {
    root.render(<QueryClientProvider client={client}><Probe />{withMessagingView && <MessagingView />}{withMfaOverlay && <MfaObserver />}</QueryClientProvider>);
  });
  await advance(1);
};

const vncReady = (loggedIn: boolean) => ({ status: 'ready', token: 't1', loggedIn, jobRunning: false, mode: 'auto', visibleOnDisplay: false, loginRequired: false });

beforeEach(() => {
  vi.useFakeTimers();
  for (const m of [get, post, del, toast, onLoginSuccess, messagingStatus]) m.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // The Nachrichten page keeps this query alive: the stale "not logged in" answer it holds is the bug.
  messagingStatus.mockResolvedValue({ status: 'not_started', userId: null });
  void client.fetchQuery({ queryKey: ['messaging-status'], queryFn: messagingStatus });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('useVncLogin after a successful manual login', () => {
  async function loginAndCloseModal() {
    get.mockResolvedValue(vncReady(true));
    post.mockResolvedValue({ token: 't1' });
    await mount();
    await act(async () => { await latest.start(); });
    await advance(3000);
    await advance(3000); // two logged-in polls confirm the login and close the window
  }

  it('waits for the server adoption (DELETE) before it refetches the messaging status', async () => {
    const gate = Promise.withResolvers<void>();
    const finishDelete = gate.resolve;
    del.mockReturnValue(gate.promise);
    messagingStatus.mockClear();
    await loginAndCloseModal();

    expect(del).toHaveBeenCalledWith('/api/bot/vnc');
    expect(latest.adopting).toBe(true);
    expect(messagingStatus).not.toHaveBeenCalled();
    expect(onLoginSuccess).not.toHaveBeenCalled();

    messagingStatus.mockResolvedValue({ status: 'ready', userId: 7 });
    await act(async () => { finishDelete(); });
    await advance(1);

    expect(messagingStatus).toHaveBeenCalled();
    expect(client.getQueryData(['messaging-status'])).toMatchObject({ status: 'ready' });
    expect(latest.adopting).toBe(false);
    expect(onLoginSuccess).toHaveBeenCalledTimes(1);
  });

  it('polls the status briefly while the adoption is still catching up, then stops', async () => {
    del.mockResolvedValue(undefined);
    messagingStatus.mockClear();
    messagingStatus
      .mockResolvedValueOnce({ status: 'not_started', userId: null })
      .mockResolvedValueOnce({ status: 'not_started', userId: null })
      .mockResolvedValue({ status: 'ready', userId: 7 });
    await loginAndCloseModal();
    await advance(5000);

    expect(client.getQueryData(['messaging-status'])).toMatchObject({ status: 'ready' });
    expect(latest.adopting).toBe(false);
  });

  it('gives up after a few tries so the spinner never hangs', async () => {
    del.mockResolvedValue(undefined);
    await loginAndCloseModal();
    await advance(20_000);

    expect(latest.adopting).toBe(false);
    expect(messagingStatus.mock.calls.length).toBeLessThan(10);
  });

  it('also refreshes the messaging status when the user closes the window by hand', async () => {
    del.mockResolvedValue(undefined);
    get.mockResolvedValue(vncReady(false));
    post.mockResolvedValue({ token: 't1' });
    await mount();
    await act(async () => { await latest.openWindow(); });
    messagingStatus.mockClear().mockResolvedValue({ status: 'ready', userId: 7 });
    await act(async () => { await latest.close(); });
    await advance(1);

    expect(del).toHaveBeenCalledWith('/api/bot/vnc');
    expect(messagingStatus).toHaveBeenCalled();
  });

  // Job pages hold no messaging view: a cached, unobserved status must not be refetched (and polled) for nothing.
  it('does not refetch a messaging status nobody is showing', async () => {
    del.mockResolvedValue(undefined);
    get.mockResolvedValue(vncReady(true));
    post.mockResolvedValue({ token: 't1' });
    await mount(false);
    messagingStatus.mockClear();
    await act(async () => { await latest.start(); });
    await advance(3000);
    await advance(3000);
    await advance(6000);

    expect(del).toHaveBeenCalled();
    expect(messagingStatus).not.toHaveBeenCalled();
    expect(onLoginSuccess).toHaveBeenCalledTimes(1);
  });

  // The always-mounted MfaOverlay observes the same status on every page: it is no Nachrichten view.
  it('does not refetch (or poll) a status that only the global MfaOverlay observes', async () => {
    del.mockResolvedValue(undefined);
    get.mockResolvedValue(vncReady(true));
    post.mockResolvedValue({ token: 't1' });
    await mount(false, true);
    messagingStatus.mockClear();
    await act(async () => { await latest.start(); });
    await advance(3000);
    await advance(3000);
    await advance(6000);

    expect(messagingStatus).not.toHaveBeenCalled();
    expect(onLoginSuccess).toHaveBeenCalledTimes(1);
  });
});
