import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({
  runStateTransition: vi.fn(),
}));

vi.mock('@/lib/pwa/view-transition', () => ({
  runStateTransition: (update: () => void, direction?: string) => { mocks.runStateTransition(direction); update(); },
}));
vi.mock('@/hooks/useMessages', () => ({
  useMessagingStatus: () => ({ data: { status: 'ready' }, isLoading: false }),
  useConversations: () => ({
    data: { pages: [{ conversations: [{ id: 'c1' }], numUnreadMessages: 0, _meta: { numFound: 1 } }] },
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    isRefetching: false,
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
  }),
  useResponderStatus: () => ({ data: undefined }),
  useSubmitMessagingMfa: () => ({ mutate: vi.fn() }),
  usePrepareMessagingMfa: () => ({ mutate: vi.fn() }),
  useStartMessaging: () => ({ mutate: vi.fn() }),
  useStopMessaging: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => ({ isAiAvailable: false }) }));
vi.mock('@/hooks/useVncLogin', () => ({ useVncLogin: () => ({ stop: vi.fn() }) }));
vi.mock('@/hooks/useKleinanzeigenLoginReset', () => ({ useKleinanzeigenLoginReset: () => ({}) }));
vi.mock('@/components/messages/ConversationList', () => ({
  ConversationList: ({ onSelect }: { onSelect: (id: string) => void }) => <button id="select" onClick={() => onSelect('c1')}>c1</button>,
}));
vi.mock('@/components/messages/ChatView', () => ({
  ChatView: ({ onBack }: { onBack: () => void }) => <button id="back" onClick={onBack}>back</button>,
}));
vi.mock('@/components/messages/ResponderProtectionBanner', () => ({ ResponderProtectionBanner: () => null, ResponderLimitActions: () => null, describePause: () => '' }));
vi.mock('@/components/messages/ResponderModePill', () => ({ ResponderModePill: () => null }));
vi.mock('@/components/bot/MfaCodeInput', () => ({ MfaCodeInput: () => null }));
vi.mock('@/components/bot/VncLoginModal', () => ({ VncLoginModal: () => null }));
vi.mock('@/components/messages/MessagesBlockedNotice', () => ({ MessagesBlockedNotice: () => null }));

import MessagesPage from '../page';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

beforeEach(async () => {
  mocks.runStateTransition.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<QueryClientProvider client={new QueryClient()}><MessagesPage /></QueryClientProvider>);
  });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('messages list <-> conversation', () => {
  it('messages select runs a view transition with direction forward', async () => {
    await act(async () => { host.querySelector<HTMLButtonElement>('#select')?.click(); });
    expect(mocks.runStateTransition).toHaveBeenCalledWith('forward');
    expect(host.querySelector('#back')).not.toBeNull();
  });

  it('back runs it with direction back', async () => {
    await act(async () => { host.querySelector<HTMLButtonElement>('#select')?.click(); });
    mocks.runStateTransition.mockReset();
    await act(async () => { host.querySelector<HTMLButtonElement>('#back')?.click(); });
    expect(mocks.runStateTransition).toHaveBeenCalledWith('back');
    expect(host.querySelector('#back')).toBeNull();
  });
});
