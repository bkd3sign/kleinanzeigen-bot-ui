import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const h = vi.hoisted(() => ({ conversation: vi.fn(), del: vi.fn(), invalidated: vi.fn() }));

vi.mock('@/lib/api/client', async (orig) => {
  const actual = await orig<typeof import('@/lib/api/client')>();
  return {
    ...actual,
    api: {
      get: async (url: string) => {
        if (url.startsWith('/api/messages/c1')) return h.conversation();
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
  useResponderControl: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/components/ui', async (orig) => ({ ...(await orig<typeof import('@/components/ui')>()), useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/components/bot/BotBanner', () => ({ BotBanner: () => null }));
vi.mock('../ChatAdMenu', () => ({ ChatAdMenu: () => null }));

import { ChatView } from '../ChatView';
import { ApiError } from '@/lib/api/client';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const blockedError = (blocked: Record<string, unknown>) => new ApiError(503, 'Server detail', { detail: 'Server detail', blocked });
const detail = { conversationId: 'c1', role: 'Seller', buyerName: 'Anna', sellerName: 'Ich', adTitle: 'Fahrrad', adPriceInEuroCent: 0, adStatus: 'ACTIVE', messages: [] };

let root: Root;
let host: HTMLElement;
let client: QueryClient;

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const buttonByText = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));

Element.prototype.scrollIntoView = vi.fn();  // jsdom has none

async function mount(onBack?: () => void) {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(client, 'invalidateQueries').mockImplementation(h.invalidated);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<QueryClientProvider client={client}><ChatView conversationId="c1" onBack={onBack} /></QueryClientProvider>); });
  await advance(1);
}

beforeEach(() => {
  vi.useFakeTimers();
  h.conversation.mockReset();
  h.del.mockReset().mockResolvedValue({});
  h.invalidated.mockReset();
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('ChatView while the messages request is blocked', () => {
  it('shows the shared notice instead of an endless spinner, and no login re-check', async () => {
    h.conversation.mockRejectedValue(blockedError({ reason: 'profile-busy', owner: 'bot' }));
    await mount();
    expect(host.textContent).toContain('Nachrichten gerade nicht abrufbar');
    expect(host.textContent).toContain('Ein Bot-Lauf nutzt gerade den Browser');
    expect(buttonByText('Jetzt erneut versuchen')).toBeDefined();
    expect(h.invalidated).not.toHaveBeenCalledWith({ queryKey: ['messaging-status'] });
  });

  it('keeps the back button (mobile has no other way back to the list)', async () => {
    h.conversation.mockRejectedValue(blockedError({ reason: 'profile-busy', owner: 'bot' }));
    const onBack = vi.fn();
    await mount(onBack);
    await act(async () => { (host.querySelector('button[title="Zurück"]') as HTMLButtonElement).click(); });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('keeps polling while blocked and shows the thread once the block is over', async () => {
    h.conversation.mockRejectedValueOnce(blockedError({ reason: 'profile-busy', owner: 'bot' })).mockResolvedValue(detail);
    await mount();
    expect(host.textContent).toContain('Nachrichten gerade nicht abrufbar');
    await advance(15_000);
    expect(host.textContent).not.toContain('Nachrichten gerade nicht abrufbar');
    expect(host.textContent).toContain('Anna');
  });

  it('„Jetzt erneut versuchen“ refetches the thread', async () => {
    h.conversation.mockRejectedValue(blockedError({ reason: 'refused' }));
    await mount();
    expect(h.conversation).toHaveBeenCalledTimes(1);
    await act(async () => { buttonByText('Jetzt erneut versuchen')?.click(); });
    await advance(1);
    expect(h.conversation).toHaveBeenCalledTimes(2);
  });

  it('any other error stops polling and re-checks the login status', async () => {
    h.conversation.mockRejectedValue(new ApiError(500, 'Boom', { detail: 'Boom' }));
    await mount();
    await advance(60_000);
    expect(h.conversation).toHaveBeenCalledTimes(1);
    expect(h.invalidated).toHaveBeenCalledWith({ queryKey: ['messaging-status'] });
  });
});
