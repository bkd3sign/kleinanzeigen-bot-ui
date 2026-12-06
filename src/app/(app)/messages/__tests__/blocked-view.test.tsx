import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({
  messaging: { status: 'ready', userId: 7 } as Record<string, unknown>,
  messages: vi.fn(),
  del: vi.fn(),
}));

vi.mock('@/lib/api/client', async (orig) => {
  const actual = await orig<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    api: {
      get: async (url: string) => {
        if (url.startsWith('/api/messages/status')) return h.messaging;
        if (url.startsWith('/api/messages?')) return h.messages();
        if (url.startsWith('/api/bot/vnc')) return { status: 'ready', token: 't', loggedIn: false, jobRunning: false, mode: 'visible', visibleOnDisplay: true, loginRequired: false };
        return {};
      },
      post: vi.fn(),
      delete: h.del,
    },
  };
});
vi.mock('@/hooks/useMessages', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useMessages')>()),
  useResponderStatus: () => ({ data: undefined }),
}));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => ({ isAiAvailable: false }) }));
vi.mock('@/components/ui', async (orig) => ({ ...(await orig<typeof import('@/components/ui')>()), useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/components/messages/ConversationList', () => ({ ConversationList: () => <div data-testid="list" /> }));
vi.mock('@/components/messages/ChatView', () => ({ ChatView: () => null }));
vi.mock('@/components/messages/ResponderProtectionBanner', () => ({ ResponderProtectionBanner: () => null, ResponderLimitActions: () => null, describePause: () => '' }));

import MessagesPage from '../page';
import { ApiError } from '@/lib/api/client';
import { localClock } from '@/lib/format-date';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const BOT_TEXT = 'Ein Bot-Lauf nutzt gerade den Browser, und ohne Browser lässt Kleinanzeigen keinen Abruf zu. Die Nachrichten laden automatisch, sobald er fertig ist.';
const LOGIN_TEXT = 'Das Login-Fenster nutzt gerade den Browser. Schließ es, dann laden die Nachrichten automatisch.';

const page = { conversations: [{ id: 'c1' }], numUnreadMessages: 0, _meta: { numFound: 1, pageNum: 0, pageSize: 25 } };
const blockedError = (blocked: Record<string, unknown>, detail = 'Server detail') => new ApiError(503, detail, { detail, blocked });

let root: Root;
let host: HTMLElement;
let client: QueryClient;

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const buttonByText = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));

async function mount() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<QueryClientProvider client={client}><MessagesPage /></QueryClientProvider>); });
  await advance(1);
}

beforeEach(() => {
  vi.useFakeTimers();
  h.messaging = { status: 'ready', userId: 7 };
  h.messages.mockReset();
  h.del.mockReset().mockResolvedValue({});
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('Nachrichten blocked and nothing loaded yet', () => {
  it('bot run: title, bot text, retry button, no login-window button', async () => {
    h.messages.mockRejectedValue(blockedError({ reason: 'profile-busy', owner: 'bot' }));
    await mount();
    expect(host.textContent).toContain('Nachrichten gerade nicht abrufbar');
    expect(host.textContent).toContain(BOT_TEXT);
    expect(host.textContent).not.toContain('Fehler beim Laden');
    expect(buttonByText('Jetzt erneut versuchen')).toBeDefined();
    expect(buttonByText('Login-Fenster schließen')).toBeUndefined();
  });

  it('login window: login text and „Login-Fenster schließen“ stops the window in visible mode too (DELETE)', async () => {
    h.messages.mockRejectedValue(blockedError({ reason: 'profile-busy', owner: 'login-window' }));
    await mount();
    expect(host.textContent).toContain(LOGIN_TEXT);
    await act(async () => { buttonByText('Login-Fenster schließen')?.click(); });
    await advance(1);
    expect(h.del).toHaveBeenCalledWith('/api/bot/vnc');
  });

  it('„Login-Fenster schließen“ spins and ignores a second click while the teardown runs', async () => {
    h.messages.mockRejectedValue(blockedError({ reason: 'profile-busy', owner: 'login-window' }));
    const teardown = Promise.withResolvers<object>();
    h.del.mockReturnValue(teardown.promise);
    await mount();
    const button = buttonByText('Login-Fenster schließen') as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    await act(async () => { button.click(); });
    await advance(1);
    const pending = buttonByText('Login-Fenster schließen') as HTMLButtonElement;
    expect(pending.disabled).toBe(true);
    expect(pending.querySelector('span[aria-hidden="true"]')).not.toBeNull();
    await act(async () => { pending.click(); });
    expect(h.del).toHaveBeenCalledTimes(1);
    await act(async () => { teardown.resolve({}); });
    await advance(1);
    expect((buttonByText('Login-Fenster schließen') as HTMLButtonElement).disabled).toBe(false);
  });

  it('refused with retryAt: names the clock time of the next attempt', async () => {
    const retryAt = new Date(2026, 10, 27, 14, 5).getTime();
    h.messages.mockRejectedValue(blockedError({ reason: 'refused', retryAt }));
    await mount();
    expect(host.textContent).toContain(`Kleinanzeigen lehnt den Abruf gerade ab. Neuer Versuch automatisch um ${localClock(retryAt)}.`);
  });

  it('refused without retryAt: shows the server detail', async () => {
    h.messages.mockRejectedValue(blockedError({ reason: 'refused' }, 'Kleinanzeigen lehnt den Abruf gerade ab. Neuer Versuch läuft automatisch.'));
    await mount();
    expect(host.textContent).toContain('Kleinanzeigen lehnt den Abruf gerade ab. Neuer Versuch läuft automatisch.');
  });

  it('„Jetzt erneut versuchen“ refetches', async () => {
    h.messages.mockRejectedValue(blockedError({ reason: 'profile-busy', owner: 'bot' }));
    await mount();
    expect(h.messages).toHaveBeenCalledTimes(1);
    await act(async () => { buttonByText('Jetzt erneut versuchen')?.click(); });
    await advance(1);
    expect(h.messages).toHaveBeenCalledTimes(2);
  });

  it('refetches every 30 s while blocked and switches to the inbox without reload', async () => {
    h.messages.mockRejectedValueOnce(blockedError({ reason: 'profile-busy', owner: 'bot' })).mockResolvedValue(page);
    await mount();
    expect(host.textContent).toContain('Nachrichten gerade nicht abrufbar');
    await advance(30_000);
    expect(host.textContent).not.toContain('Nachrichten gerade nicht abrufbar');
    expect(host.querySelector('[data-testid="list"]')).not.toBeNull();
  });

  it('any other error keeps „Fehler beim Laden“', async () => {
    h.messages.mockRejectedValue(new ApiError(500, 'Boom', { detail: 'Boom' }));
    await mount();
    expect(host.textContent).toContain('Fehler beim Laden');
    expect(host.textContent).toContain('Boom');
  });
});

describe('Nachrichten blocked with a list already loaded', () => {
  async function loadThenBlock(blocked: Record<string, unknown>) {
    h.messages.mockResolvedValueOnce(page).mockRejectedValue(blockedError(blocked));
    await mount();
    expect(host.querySelector('[data-testid="list"]')).not.toBeNull();
    await act(async () => { await client.refetchQueries({ queryKey: ['conversations'] }); });
    await advance(1);
  }

  // The notice sits in the list panel, before the list: the full-page view would not render the list at all.
  function expectNoticeAboveList(text: string) {
    const list = host.querySelector('[data-testid="list"]');
    expect(list).not.toBeNull();
    const notice = [...host.querySelectorAll('div')].filter((d) => d.textContent?.includes(text) && !d.contains(list)).pop();
    expect(notice).toBeDefined();
    expect(notice!.compareDocumentPosition(list!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(host.textContent).toContain('Nachrichten gerade nicht abrufbar');
  }

  it('keeps the list rendered and shows the reason with its buttons above it', async () => {
    await loadThenBlock({ reason: 'profile-busy', owner: 'login-window' });
    expectNoticeAboveList(LOGIN_TEXT);
    expect(buttonByText('Login-Fenster schließen')).toBeDefined();
    expect(buttonByText('Jetzt erneut versuchen')).toBeDefined();
  });

  it('browserless + bot block: the same notice (with retry) replaces the banner', async () => {
    h.messaging = { status: 'browserless', userId: 7, botCommand: 'publish' };
    h.messages.mockResolvedValueOnce(page).mockRejectedValue(blockedError({ reason: 'profile-busy', owner: 'bot' }));
    await mount();
    expect(host.textContent).toContain('werden weiter beantwortet');
    await act(async () => { await client.refetchQueries({ queryKey: ['conversations'] }); });
    await advance(1);
    expectNoticeAboveList(BOT_TEXT);
    expect(host.textContent).not.toContain('werden weiter beantwortet');
    expect(host.textContent).not.toContain('Bot führt');
    expect(buttonByText('Jetzt erneut versuchen')).toBeDefined();
  });
});
