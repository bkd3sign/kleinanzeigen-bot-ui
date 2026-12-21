import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import { makeTmpBotDir, rec } from './helpers';
import type { PushMessage } from '../types';

const sendNotification = vi.fn();
vi.mock('web-push', () => ({
  sendNotification: (...args: unknown[]) => sendNotification(...args),
  generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }),
}));

let dir: string;

beforeEach(async () => {
  dir = makeTmpBotDir();
  sendNotification.mockReset();
  sendNotification.mockResolvedValue({ statusCode: 201 });
  vi.resetModules();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
  delete process.env.PUSH_DISABLED;
  delete (globalThis as { __pushBadgeSources?: unknown }).__pushBadgeSources;
});

const msg = (over: Partial<PushMessage> = {}): PushMessage => ({
  type: 'job_failed',
  title: 'Titel',
  body: 'Text',
  url: '/jobs',
  tag: 'job-1',
  ...over,
});

async function setup(records: ReturnType<typeof rec>[]) {
  const store = await import('../store');
  for (const r of records) await store.upsertSubscription(dir, r);
  return { store, send: await import('../send'), badge: await import('../badge') };
}

const payloadOf = (call: number) => JSON.parse(sendNotification.mock.calls[call][1] as string);

describe('toDeclarativePayload', () => {
  it('has web_push 8030 and absolute navigate url from record origin', async () => {
    const { toDeclarativePayload } = await import('../send');
    const p = JSON.parse(toDeclarativePayload(msg(), 'https://app.test', 3));
    expect(p.web_push).toBe(8030);
    expect(p.notification.navigate).toBe('https://app.test/jobs');
    expect(p.notification.app_badge).toBe('3');
    expect(p.type).toBe('job_failed');
  });

  it('omits app_badge without badge', async () => {
    const { toDeclarativePayload } = await import('../send');
    expect(JSON.parse(toDeclarativePayload(msg(), 'https://app.test', null)).notification).not.toHaveProperty('app_badge');
  });

  it('maps actions with absolute navigate urls', async () => {
    const { toDeclarativePayload } = await import('../send');
    const p = JSON.parse(
      toDeclarativePayload(msg({ actions: [{ action: 'open', title: 'Öffnen', url: '/ads?x=1' }] }), 'https://app.test', null),
    );
    expect(p.notification.actions).toEqual([{ action: 'open', title: 'Öffnen', navigate: 'https://app.test/ads?x=1' }]);
  });

  it('payload has no fields beyond the declarative format', async () => {
    const { toDeclarativePayload } = await import('../send');
    const p = JSON.parse(toDeclarativePayload(msg({ bypassQuiet: true }), 'https://app.test', 1));
    expect(Object.keys(p).sort()).toEqual(['notification', 'type', 'web_push']);
    expect(Object.keys(p.notification).sort()).toEqual(['app_badge', 'body', 'navigate', 'tag', 'title']);
  });
});

describe('isQuietNow', () => {
  const q = { enabled: true, from: '22:00', to: '07:00', tz: 'UTC' };
  const at = (hhmm: string) => new Date(`2026-11-28T${hhmm}:00Z`);

  it('22:00–07:00 true at 23:30 and 06:59, false at 07:00 and 21:59', async () => {
    const { isQuietNow } = await import('../send');
    expect(isQuietNow(q, at('23:30'))).toBe(true);
    expect(isQuietNow(q, at('06:59'))).toBe(true);
    expect(isQuietNow(q, at('07:00'))).toBe(false);
    expect(isQuietNow(q, at('21:59'))).toBe(false);
    expect(isQuietNow(q, at('22:00'))).toBe(true);
  });

  it('same-day window 12:00–14:00', async () => {
    const { isQuietNow } = await import('../send');
    const day = { ...q, from: '12:00', to: '14:00' };
    expect(isQuietNow(day, at('12:00'))).toBe(true);
    expect(isQuietNow(day, at('13:59'))).toBe(true);
    expect(isQuietNow(day, at('14:00'))).toBe(false);
    expect(isQuietNow(day, at('11:59'))).toBe(false);
  });

  it('respects tz (Europe/Berlin vs UTC)', async () => {
    const { isQuietNow } = await import('../send');
    // 21:30 UTC = 22:30 in Berlin (CET, November)
    expect(isQuietNow({ ...q, tz: 'Europe/Berlin' }, at('21:30'))).toBe(true);
    expect(isQuietNow({ ...q, tz: 'UTC' }, at('21:30'))).toBe(false);
  });

  it('is false when disabled, empty window or unknown tz', async () => {
    const { isQuietNow } = await import('../send');
    expect(isQuietNow({ ...q, enabled: false }, at('23:30'))).toBe(false);
    expect(isQuietNow({ ...q, from: '08:00', to: '08:00' }, at('08:00'))).toBe(false);
    expect(isQuietNow({ ...q, tz: 'Nowhere/Land' }, at('23:30'))).toBe(false);
  });
});

describe('sendPush', () => {
  it('skips subscriptions with type disabled', async () => {
    const { send } = await setup([
      rec('https://fcm.googleapis.com/p/on'),
      rec('https://fcm.googleapis.com/p/off', { prefs: { ...rec('x').prefs, job_failed: false } }),
    ]);
    await send.sendPush(dir, msg());
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification.mock.calls[0][0].endpoint).toBe('https://fcm.googleapis.com/p/on');
  });

  it('removes subscription on 404 and 410', async () => {
    const { send, store } = await setup([rec('https://fcm.googleapis.com/p/404'), rec('https://fcm.googleapis.com/p/410'), rec('https://fcm.googleapis.com/p/ok')]);
    sendNotification.mockImplementation(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith('404')) throw Object.assign(new Error('gone'), { statusCode: 404 });
      if (sub.endpoint.endsWith('410')) throw Object.assign(new Error('gone'), { statusCode: 410 });
      return { statusCode: 201 };
    });
    await send.sendPush(dir, msg());
    expect(store.readSubscriptions(dir).map((r) => r.endpoint)).toEqual(['https://fcm.googleapis.com/p/ok']);
  });

  it('keeps subscription on 500 and timeout', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { send, store } = await setup([rec('https://fcm.googleapis.com/p/500'), rec('https://fcm.googleapis.com/p/hang')]);
    sendNotification.mockImplementation((sub: { endpoint: string }) =>
      sub.endpoint.endsWith('500') ? Promise.reject(Object.assign(new Error('boom'), { statusCode: 500 })) : new Promise(() => {}),
    );
    const done = send.sendPush(dir, msg());
    await vi.advanceTimersByTimeAsync(5001);
    await done;
    expect(store.readSubscriptions(dir)).toHaveLength(2);
    expect(warn).toHaveBeenCalledWith('[push]', '500');
  });

  it('subscription added during a send survives 410 cleanup', async () => {
    const { send, store } = await setup([rec('https://fcm.googleapis.com/p/dead')]);
    sendNotification.mockImplementation(async () => {
      await store.upsertSubscription(dir, rec('https://fcm.googleapis.com/p/new'));
      throw Object.assign(new Error('gone'), { statusCode: 410 });
    });
    await send.sendPush(dir, msg());
    expect(store.readSubscriptions(dir).map((r) => r.endpoint)).toEqual(['https://fcm.googleapis.com/p/new']);
  });

  it('quiet window drops job_failed but delivers action_required', async () => {
    const { send } = await setup([rec('https://fcm.googleapis.com/p/1', { quiet: { enabled: true, from: '00:00', to: '23:59', tz: 'UTC' } })]);
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
    await send.sendPush(dir, msg({ type: 'job_failed' }));
    expect(sendNotification).not.toHaveBeenCalled();
    await send.sendPush(dir, msg({ type: 'action_required', bypassQuiet: true }));
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it('bypass is explicit: an action_required without bypassQuiet is dropped in the window', async () => {
    const { send } = await setup([rec('https://fcm.googleapis.com/p/1', { quiet: { enabled: true, from: '00:00', to: '23:59', tz: 'UTC' } })]);
    vi.setSystemTime(new Date('2026-11-28T12:00:00Z'));
    await send.sendPush(dir, msg({ type: 'action_required' }));
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('every push carries the current badge', async () => {
    const { send, badge } = await setup([rec('https://fcm.googleapis.com/p/1')]);
    badge.registerBadgeSource('messages', () => 2);
    badge.registerBadgeSource('actions', () => 1);
    await send.sendPush(dir, msg());
    expect(payloadOf(0).notification.app_badge).toBe('3');
  });

  it('all badge sources off → no app_badge', async () => {
    const { send, badge } = await setup([rec('https://fcm.googleapis.com/p/1', { badge: { messages: false, reviews: false, actions: false } })]);
    badge.registerBadgeSource('messages', () => 2);
    await send.sendPush(dir, msg());
    expect(payloadOf(0).notification).not.toHaveProperty('app_badge');
  });

  it('sends only to the given endpoint', async () => {
    const { send } = await setup([rec('https://fcm.googleapis.com/p/1'), rec('https://fcm.googleapis.com/p/2')]);
    await send.sendPush(dir, msg(), { endpoint: 'https://fcm.googleapis.com/p/2' });
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification.mock.calls[0][0].endpoint).toBe('https://fcm.googleapis.com/p/2');
  });

  it('never throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { send } = await setup([rec('https://fcm.googleapis.com/p/1')]);
    sendNotification.mockImplementation(() => {
      throw new Error('sync failure');
    });
    await expect(send.sendPush(dir, msg())).resolves.toEqual({ delivered: 0, gone: 0, failed: 1 });
    expect(warn).toHaveBeenCalled();
  });

  it('notify is a no-op when push is disabled', async () => {
    const { send } = await setup([rec('https://fcm.googleapis.com/p/1')]);
    process.env.PUSH_DISABLED = '1';
    send.notify(dir, msg());
    await new Promise((r) => setTimeout(r, 10));
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('notify sends fire-and-forget when enabled', async () => {
    const { send } = await setup([rec('https://fcm.googleapis.com/p/1')]);
    send.notify(dir, msg());
    await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(1));
  });

  it('never posts to an endpoint outside the known push services, even if the store holds one', async () => {
    const { send } = await setup([rec('https://127.0.0.1/hook'), rec('https://169.254.169.254/latest'), rec('http://fcm.googleapis.com/p/plain'), rec('https://fcm.googleapis.com/p/ok')]);
    const result = await send.sendPush(dir, msg(), { ignorePrefs: true });
    expect(sendNotification).toHaveBeenCalledTimes(1);
    expect(sendNotification.mock.calls[0][0].endpoint).toBe('https://fcm.googleapis.com/p/ok');
    expect(result.delivered).toBe(1);
  });

  it('logs the reason class only, never the error message (endpoint, host, paths)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { send } = await setup([rec('https://fcm.googleapis.com/p/1')]);
    sendNotification.mockRejectedValue(new Error('getaddrinfo ENOTFOUND fcm.googleapis.com/p/1 anna@example.test'));
    await send.sendPush(dir, msg());
    expect(warn.mock.calls.flat().join(' ')).not.toMatch(/ENOTFOUND|anna@|googleapis/);
    expect(warn).toHaveBeenCalledWith('[push]', 'Error');
  });
});

describe('import boundary', () => {
  it('push core loads while bot/messaging modules are mocked to throw on import', async () => {
    vi.doMock('@/lib/bot/jobs', () => {
      throw new Error('push core must not import src/lib/bot');
    });
    vi.doMock('@/lib/bot/queue', () => {
      throw new Error('push core must not import src/lib/bot');
    });
    vi.doMock('@/lib/messaging/gateway', () => {
      throw new Error('push core must not import src/lib/messaging');
    });
    vi.doMock('@/lib/messaging/protection', () => {
      throw new Error('push core must not import src/lib/messaging');
    });
    await expect(
      Promise.all([import('../types'), import('../vapid'), import('../store'), import('../send'), import('../badge')]),
    ).resolves.toHaveLength(5);
    vi.doUnmock('@/lib/bot/jobs');
    vi.doUnmock('@/lib/bot/queue');
    vi.doUnmock('@/lib/messaging/gateway');
    vi.doUnmock('@/lib/messaging/protection');
  });
});
