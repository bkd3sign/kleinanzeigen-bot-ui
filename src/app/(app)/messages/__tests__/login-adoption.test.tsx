import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({
  messaging: { status: 'not_started', userId: null } as Record<string, unknown>,
  vncLoggedIn: false,
  vncMode: 'visible',
  visibleOnDisplay: false,
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
}));

vi.mock('@/lib/api/client', async (orig) => ({ ...(await orig<typeof import('@/lib/api/client')>()), api: { get: h.get, post: h.post, delete: h.del } }));
vi.mock('@/hooks/useMessages', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useMessages')>()),
  useResponderStatus: () => ({ data: undefined }),
  useConversations: () => ({
    data: { pages: [{ conversations: [], numUnreadMessages: 0, _meta: { numFound: 0 } }] },
    isLoading: false, error: null, fetchNextPage: vi.fn(), hasNextPage: false, isFetchingNextPage: false,
  }),
}));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => ({ isAiAvailable: false }) }));
vi.mock('@/components/ui', async (orig) => ({ ...(await orig<typeof import('@/components/ui')>()), useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/components/messages/ConversationList', () => ({ ConversationList: () => null }));
vi.mock('@/components/messages/ChatView', () => ({ ChatView: () => null }));
vi.mock('@/components/bot/VncLoginModal', () => ({ VncLoginModal: () => <div data-testid="vnc-modal" /> }));

import MessagesPage from '../page';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let client: QueryClient;

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const buttonByText = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));

beforeEach(async () => {
  vi.useFakeTimers();
  Object.assign(h, { messaging: { status: 'not_started', userId: null }, vncLoggedIn: false, vncMode: 'visible', visibleOnDisplay: false });
  h.get.mockReset().mockImplementation(async (url: string) => {
    if (url.startsWith('/api/messages/status')) return h.messaging;
    if (url.startsWith('/api/bot/vnc')) return { status: 'ready', token: 't1', loggedIn: h.vncLoggedIn, jobRunning: false, mode: h.vncMode, visibleOnDisplay: h.visibleOnDisplay, loginRequired: false };
    return {};
  });
  h.post.mockReset().mockResolvedValue({ token: 't1' });
  // The server adopts the login while it closes the window (DELETE): only then is messaging connected.
  h.del.mockReset().mockImplementation(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 800));
    h.messaging = { status: 'ready', userId: 7 };
  });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<QueryClientProvider client={client}><MessagesPage /></QueryClientProvider>); });
  await advance(1);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('Nachrichten after a successful manual login in the VNC window', () => {
  it('shows the inbox by itself — no manual reload', async () => {
    expect(host.textContent).toContain('Mit Kleinanzeigen verbinden');

    await act(async () => { buttonByText('Chrome öffnen')?.click(); });
    await advance(1);
    h.vncLoggedIn = true;
    await advance(3000);
    await advance(3000); // two logged-in polls confirm the login: window closes, server adopts, status is refetched
    await advance(1500); // the server still needs a moment to adopt (DELETE) — the page waits for it

    expect(host.textContent).not.toContain('Chrome öffnen');
    expect(host.textContent).not.toContain('Login erforderlich');
    expect(host.textContent).toContain('Keine Nachrichten'); // empty inbox
  });

  it('shows „Verbinde mit Kleinanzeigen …“ while the server still adopts the login', async () => {
    const gate = Promise.withResolvers<void>();
    h.del.mockImplementation(async () => { await gate.promise; h.messaging = { status: 'ready', userId: 7 }; });

    await act(async () => { buttonByText('Chrome öffnen')?.click(); });
    await advance(1);
    h.vncLoggedIn = true;
    await advance(3000);
    await advance(3000);

    expect(host.textContent).toContain('Verbinde mit Kleinanzeigen …');
    expect(host.textContent).not.toContain('Chrome öffnen');

    await act(async () => { gate.resolve(); });
    await advance(10);
    expect(host.textContent).not.toContain('Verbinde mit Kleinanzeigen');
  });

  it('keeps showing the login prompt (not a stale error) when adoption did not connect', async () => {
    h.del.mockImplementation(async () => { /* nothing adopted */ });
    await act(async () => { buttonByText('Chrome öffnen')?.click(); });
    await advance(1);
    h.vncLoggedIn = true;
    await advance(3000);
    await advance(3000);
    await advance(10_000); // the short status polling gives up

    expect(host.textContent).not.toContain('Verbinde mit Kleinanzeigen');
    expect(host.textContent).toContain('Chrome öffnen');
  });
});

// The status can turn ready without this window's own auto-close (e.g. another path connected messaging):
// the login prompt unmounts and must not leave the kiosk Chromium running.
describe('LoginView unmount while the login window is open', () => {
  async function openWindowThenConnect() {
    await act(async () => { buttonByText('Chrome öffnen')?.click(); });
    await advance(1);
    h.messaging = { status: 'ready', userId: 7 };
    await act(async () => { await client.invalidateQueries(); });
    await advance(1);
  }

  it('when the status turns ready while the login window is open, LoginView closes it on unmount', async () => {
    await openWindowThenConnect();
    expect(host.textContent).not.toContain('Chrome öffnen');
    await advance(1000);
    expect(h.del).toHaveBeenCalledTimes(1);
    expect(h.del).toHaveBeenCalledWith('/api/bot/vnc');
  });

  it('visible mode on the display: the window is only hidden, no DELETE', async () => {
    h.visibleOnDisplay = true;
    await openWindowThenConnect();
    await advance(1000);
    expect(h.del).not.toHaveBeenCalled();
  });

  it('does not tear anything down while the window is closed', async () => {
    h.messaging = { status: 'ready', userId: 7 };
    await act(async () => { await client.invalidateQueries(); });
    await advance(1000);
    expect(h.del).not.toHaveBeenCalled();
  });
});

// Auto mode, the last browser login ended in a redirect loop: the plain headless "Anmelden" would run into the
// loop again on the same profile, so the page offers the visible browser (and, when it keeps looping, the reset).
describe('Nachrichten login prompt in auto mode after a login loop', () => {
  async function withLoop(loginLoop: 'recovered' | 'stuck') {
    h.vncMode = 'auto';
    h.messaging = { status: 'not_started', userId: null, loginLoop };
    await act(async () => { await client.invalidateQueries(); });
    await advance(1);
  }

  it('offers „Chrome öffnen“ instead of the plain „Anmelden“ and shows the loop notice', async () => {
    await withLoop('recovered');
    expect(buttonByText('Chrome öffnen')).toBeDefined();
    expect(buttonByText('Anmelden')).toBeUndefined();
    expect(host.textContent).toContain('hing in einer Schleife');
  });

  it('makes „Zurücksetzen und neu starten“ the main button when the loop persists', async () => {
    await withLoop('stuck');
    const buttons = [...host.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons[0]).toContain('Zurücksetzen und neu starten');
    expect(buttons).toContain('Chrome öffnen');
  });

  // The fresh window is a login-recovery window like „Chrome öffnen“: it closes itself on a detected login and
  // hands the session to messaging, so the inbox appears without a reload.
  it('„Zurücksetzen und neu starten“ opens a recovery window that hands the login over', async () => {
    await withLoop('stuck');
    await act(async () => { buttonByText('Zurücksetzen und neu starten')?.click(); });
    await advance(1);
    const confirm = [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Zurücksetzen');
    await act(async () => { confirm?.click(); });
    await advance(1);
    expect(h.post).toHaveBeenCalledWith('/api/bot/login-reset', { restart: false });
    expect(h.post).toHaveBeenCalledWith('/api/bot/vnc');

    h.vncLoggedIn = true;
    await advance(3000);
    await advance(3000);
    await advance(1500);

    expect(h.del).toHaveBeenCalledWith('/api/bot/vnc');
    expect(host.textContent).not.toContain('Chrome öffnen');
    expect(host.textContent).toContain('Keine Nachrichten');
  });
});
