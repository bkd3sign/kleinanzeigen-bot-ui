import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const status = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock('@/hooks/useMessages', () => ({
  useMessagingStatus: () => ({ data: status.value, isLoading: false }),
  useConversations: () => ({ data: undefined, isLoading: true, error: null, refetch: vi.fn(), isRefetching: false, fetchNextPage: vi.fn(), hasNextPage: false, isFetchingNextPage: false }),
  useResponderStatus: () => ({ data: undefined }),
  useSubmitMessagingMfa: () => ({ mutate: vi.fn() }),
  usePrepareMessagingMfa: () => ({ mutate: vi.fn() }),
  useStartMessaging: () => ({ mutate: vi.fn() }),
  useStopMessaging: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => ({ isAiAvailable: false }) }));
vi.mock('@/hooks/useVncLogin', () => ({ useVncLogin: () => ({ stop: vi.fn() }) }));
vi.mock('@/hooks/useKleinanzeigenLoginReset', () => ({ useKleinanzeigenLoginReset: () => ({}) }));
vi.mock('@/components/messages/ResponderProtectionBanner', () => ({ ResponderProtectionBanner: () => null, ResponderLimitActions: () => null, describePause: () => '' }));
vi.mock('@/components/messages/ResponderModePill', () => ({ ResponderModePill: () => null }));
vi.mock('@/components/bot/MfaCodeInput', () => ({ MfaCodeInput: () => null }));
vi.mock('@/components/bot/VncLoginModal', () => ({ VncLoginModal: () => null }));
vi.mock('@/components/messages/MessagesBlockedNotice', () => ({ MessagesBlockedNotice: () => null }));

import MessagesPage from '../page';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

async function render(value: Record<string, unknown>) {
  status.value = value;
  await act(async () => {
    root.render(<QueryClientProvider client={new QueryClient()}><MessagesPage /></QueryClientProvider>);
  });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('messages page while a bot job holds the browser', () => {
  it('names the running bot command under the spinner instead of a browser start', async () => {
    await render({ status: 'browserless', userId: null, botCommand: 'publish' });
    expect(host.textContent).toContain('Bot führt „publish“ aus …');
    expect(host.textContent).toContain('Nachrichten starten danach automatisch.');
    expect(host.textContent).not.toContain('Browser wird gestartet');
    expect(Array.from(host.querySelectorAll('button')).some((b) => b.textContent?.includes('Abbrechen'))).toBe(false);
  });

  it('keeps the plain start text while messaging itself starts', async () => {
    await render({ status: 'starting' });
    expect(host.textContent).toContain('Browser wird gestartet...');
    expect(host.textContent).not.toContain('Bot führt');
  });
});
