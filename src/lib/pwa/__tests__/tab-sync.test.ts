import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { broadcast, broadcastInvalidate, listenTabMessages, resetTabSync, type TabMessage } from '../tab-sync';

/** Same-name channels hear each other's posts, never their own, like windows of one browser profile. */
class FakeChannel {
  static all: FakeChannel[] = [];
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  closed = false;
  constructor(public name: string) { FakeChannel.all.push(this); }
  postMessage(data: unknown) {
    for (const other of FakeChannel.all) {
      if (other !== this && !other.closed && other.name === this.name) other.onmessage?.({ data } as MessageEvent<unknown>);
    }
  }
  close() { this.closed = true; }
}

beforeEach(() => {
  FakeChannel.all = [];
  vi.stubGlobal('BroadcastChannel', FakeChannel);
  vi.useFakeTimers();
});

afterEach(() => {
  resetTabSync();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('tab-sync', () => {
  it('delivers logout and login signals to the other window', () => {
    const received: TabMessage[] = [];
    const stop = listenTabMessages((m) => received.push(m));
    broadcast({ type: 'logout' });
    broadcast({ type: 'login', userId: 'u2' });
    expect(received).toEqual([{ type: 'logout' }, { type: 'login', userId: 'u2' }]);
    stop();
    broadcast({ type: 'logout' });
    expect(received).toHaveLength(2);
  });

  it('ignores foreign or malformed messages', () => {
    const received: TabMessage[] = [];
    listenTabMessages((m) => received.push(m));
    const sender = new FakeChannel('ka-bot');
    sender.postMessage({ type: 'login' });
    sender.postMessage({ type: 'something-else' });
    sender.postMessage('logout');
    sender.postMessage(null);
    expect(received).toEqual([]);
  });

  it('collapses a burst of changes into one invalidate signal naming every root once, after 500 ms', () => {
    const received: TabMessage[] = [];
    listenTabMessages((m) => received.push(m));
    broadcastInvalidate(['ads']);
    vi.advanceTimersByTime(300);
    broadcastInvalidate(['jobs', 'ads']);
    vi.advanceTimersByTime(499);
    expect(received).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(received).toEqual([{ type: 'invalidate', keys: ['ads', 'jobs'] }]);
  });

  it('ignores an invalidate message without a list of names', () => {
    const received: TabMessage[] = [];
    listenTabMessages((m) => received.push(m));
    const sender = new BroadcastChannel('ka-bot');
    sender.postMessage({ type: 'invalidate' });
    sender.postMessage({ type: 'invalidate', keys: [1] });
    expect(received).toEqual([]);
  });

  it('is a no-op without BroadcastChannel', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const stop = listenTabMessages(() => { throw new Error('must not be called'); });
    expect(() => broadcast({ type: 'logout' })).not.toThrow();
    expect(() => stop()).not.toThrow();
  });
});
