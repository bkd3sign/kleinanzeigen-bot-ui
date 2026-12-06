import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ broadcastInvalidate: vi.fn() }));
vi.mock('../tab-sync', () => ({ broadcastInvalidate: mocks.broadcastInvalidate }));

import { applyRemoteInvalidate, resetQuerySync, startInvalidateBroadcast } from '../query-sync';

let client: QueryClient;
let stop: () => void;
let unsubscribers: (() => void)[];

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
}

/** Cache notifications and refetches are scheduled; this lets all of them run. */
const settle = () => vi.advanceTimersByTimeAsync(50);

/** A loaded query that a mounted page observes (an "active" query); its fetcher counts the requests made from now on. */
async function seed(key: unknown[]) {
  const fetcher = vi.fn(async () => 'data');
  await client.fetchQuery({ queryKey: key, queryFn: fetcher });
  unsubscribers.push(new QueryObserver(client, { queryKey: key, queryFn: fetcher, staleTime: Infinity }).subscribe(() => {}));
  fetcher.mockClear();
  return fetcher;
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.broadcastInvalidate.mockReset();
  resetQuerySync();
  client = new QueryClient();
  unsubscribers = [];
  stop = startInvalidateBroadcast(client);
  setVisibility('visible');
});

afterEach(() => {
  stop();
  for (const unsubscribe of unsubscribers) unsubscribe();
  client.clear();
  vi.useRealTimers();
});

describe('sender', () => {
  it('announces the root key of an invalidated query', async () => {
    await seed(['ads', 'list']);
    await client.invalidateQueries({ queryKey: ['ads'], refetchType: 'none' });
    await settle();
    expect(mocks.broadcastInvalidate).toHaveBeenCalledWith(['ads']);
  });

  it.each(['messaging-status', 'unread-count', 'conversations', 'conversation', 'responder-status'])('never announces %s (Kleinanzeigen-backed or polled anyway)', async (root) => {
    await seed([root, 'x']);
    await client.invalidateQueries({ queryKey: [root], refetchType: 'none' });
    await settle();
    expect(mocks.broadcastInvalidate).not.toHaveBeenCalled();
  });

  it('does not send on what it just received from another window (no echo between windows)', async () => {
    await seed(['ads', 'list']);
    applyRemoteInvalidate(client, ['ads']);
    await settle();
    expect(mocks.broadcastInvalidate).not.toHaveBeenCalled();
  });

  it('announces a change again once the echo window has passed', async () => {
    await seed(['ads', 'list']);
    applyRemoteInvalidate(client, ['ads']);
    await vi.advanceTimersByTimeAsync(2500);
    await seed(['ads', 'other']);
    await client.invalidateQueries({ queryKey: ['ads', 'other'], refetchType: 'none' });
    await settle();
    expect(mocks.broadcastInvalidate).toHaveBeenCalledWith(['ads']);
  });

  it('stops announcing after unsubscribe', async () => {
    await seed(['ads', 'list']);
    stop();
    await client.invalidateQueries({ queryKey: ['ads'], refetchType: 'none' });
    await settle();
    expect(mocks.broadcastInvalidate).not.toHaveBeenCalled();
    stop = startInvalidateBroadcast(client);
  });
});

describe('receiver', () => {
  it('a visible window refetches the named active query and leaves others alone', async () => {
    const ads = await seed(['ads', 'list']);
    const jobs = await seed(['jobs']);
    applyRemoteInvalidate(client, ['ads']);
    await settle();
    expect(ads).toHaveBeenCalledTimes(1);
    expect(jobs).not.toHaveBeenCalled();
  });

  it('a hidden window only marks the data stale: no request at all', async () => {
    setVisibility('hidden');
    const ads = await seed(['ads', 'list']);
    applyRemoteInvalidate(client, ['ads']);
    await settle();
    expect(ads).not.toHaveBeenCalled();
    expect(client.getQueryState(['ads', 'list'])?.isInvalidated).toBe(true);
  });

  it.each(['visible', 'hidden'] as const)('Kleinanzeigen-backed queries never refetch for another window (%s)', async (state) => {
    setVisibility(state);
    const status = await seed(['messaging-status']);
    const conversation = await seed(['conversation', 'c1']);
    const list = await seed(['conversations', 20]);
    applyRemoteInvalidate(client, ['messaging-status', 'conversation', 'conversations']);
    await settle();
    expect(status).not.toHaveBeenCalled();
    expect(conversation).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
    expect(client.getQueryState(['messaging-status'])?.isInvalidated).toBe(false);
  });
});
