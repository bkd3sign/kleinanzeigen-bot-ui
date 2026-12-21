import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { makeTmpBotDir, rec } from './helpers';
import type { PushSubscriptionRecord } from '../types';

const sendNotification = vi.fn();
vi.mock('web-push', () => ({
  sendNotification: (...args: unknown[]) => sendNotification(...args),
  generateVAPIDKeys: () => ({ publicKey: 'pub', privateKey: 'priv' }),
}));

const gw = vi.hoisted(() => ({
  status: 'ready' as string,
  userId: 1 as number | null,
  statusError: null as Error | null,
  renewing: false,
  statusCalls: 0,
  list: vi.fn(),
  queueBusy: false,
  jobs: new Map<string, Record<string, unknown>>(),
  pendingReviews: 0,
  expired: false,
  rateLimitedUntil: 0,
}));

vi.mock('@/lib/messaging/gateway', () => ({
  getMessagingStatus: async () => { gw.statusCalls++; if (gw.statusError) throw gw.statusError; return { status: gw.status, userId: gw.userId }; },
  isSessionRenewing: () => gw.renewing,
  consumeSessionExpiry: () => { const was = gw.expired; gw.expired = false; return was; },
  listConversations: (...args: unknown[]) => gw.list(...args),
}));
vi.mock('@/lib/messaging/responder', () => ({ countPendingReviews: () => gw.pendingReviews, rateLimitedUntil: () => gw.rateLimitedUntil }));
vi.mock('@/lib/bot/queue', () => ({ isQueueBusy: () => gw.queueBusy }));
vi.mock('@/lib/bot/jobs', () => ({ jobs: gw.jobs }));

let dir: string;
const notify = vi.fn();
const globals = globalThis as unknown as Record<string, unknown>;

const unread = (n: number) => ({ conversations: [], numUnreadMessages: n });
const types = () => notify.mock.calls.map((c) => c[1].type as string);

beforeEach(async () => {
  dir = makeTmpBotDir();
  Object.assign(gw, { status: 'ready', userId: 1, statusError: null, renewing: false, statusCalls: 0, queueBusy: false, pendingReviews: 0, expired: false, rateLimitedUntil: 0 });
  gw.list.mockReset().mockResolvedValue(unread(0));
  gw.jobs.clear();
  notify.mockReset();
  sendNotification.mockReset().mockResolvedValue({ statusCode: 201 });
  for (const key of ['__pushWatch', '__pushBadgeSources', '__kaActionBlockedUntil']) delete globals[key];
  vi.resetModules();
  vi.doMock('../send', () => ({ notify }));
});

afterEach(async () => {
  vi.useRealTimers();
  vi.doUnmock('../send');
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.BOT_DIR;
});

/** `sub: null` → no subscription yet (the test adds its own). */
async function setup(sub: Partial<PushSubscriptionRecord> | null = {}) {
  const store = await import('../store');
  if (sub !== null) await store.upsertSubscription(dir, rec('https://fcm.googleapis.com/a', sub));
  return { watch: await import('../messaging-watch'), store };
}

describe('watchOnce: unread', () => {
  it('pushes new_message when unread rises', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir); // seeds with 0
    gw.list.mockResolvedValue(unread(2));
    await watch.watchOnce(dir);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(dir, {
      type: 'new_message',
      title: 'Neue Nachricht',
      body: '2 neue Nachrichten – unter „Nachrichten“ lesen und antworten',
      url: '/messages',
      tag: 'new-message',
      actions: [{ action: 'reply', title: 'Antworten', url: '/messages' }],
    });
    expect(gw.list).toHaveBeenCalledWith(dir, 0, 1);
  });

  it('uses the singular for one unread message', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.list.mockResolvedValue(unread(1));
    await watch.watchOnce(dir);
    expect(notify.mock.calls[0][1].body).toBe('1 neue Nachricht – unter „Nachrichten“ lesen und antworten');
  });

  it('the first observation only seeds the count (messages already unread before a restart do not ping)', async () => {
    gw.list.mockResolvedValue(unread(5));
    const { watch } = await setup();
    await watch.watchOnce(dir);
    expect(notify).not.toHaveBeenCalled();
  });

  it('does not push when unread equal or lower', async () => {
    gw.list.mockResolvedValue(unread(3));
    const { watch } = await setup();
    await watch.watchOnce(dir);
    await watch.watchOnce(dir);
    gw.list.mockResolvedValue(unread(1));
    await watch.watchOnce(dir);
    expect(notify).not.toHaveBeenCalled();
    // The lower count is the new baseline: a rise from there pushes again.
    gw.list.mockResolvedValue(unread(2));
    await watch.watchOnce(dir);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('skips unread check when queue busy or no cookie session (asserts listConversations not called)', async () => {
    const { watch } = await setup();
    gw.queueBusy = true;
    await watch.watchOnce(dir);
    gw.queueBusy = false;
    for (const status of ['error', 'not_started', 'starting', 'logging_in', 'awaiting_mfa']) {
      gw.status = status;
      await watch.watchOnce(dir);
    }
    expect(gw.list).not.toHaveBeenCalled();
  });

  it('runs on a browserless session (bot job parked messaging, cookies still valid)', async () => {
    gw.status = 'browserless';
    const { watch } = await setup();
    await watch.watchOnce(dir);
    expect(gw.list).toHaveBeenCalledTimes(1);
  });

  it('skips unread check when no subscription has new_message or badge.messages', async () => {
    const r = rec('https://fcm.googleapis.com/a');
    r.prefs.new_message = false;
    r.badge.messages = false;
    const { watch, store } = await setup(null);
    await store.upsertSubscription(dir, r);
    await watch.watchOnce(dir);
    expect(gw.list).not.toHaveBeenCalled();
  });

  it('badge-only subscription updates the count but gets no push', async () => {
    const r = rec('https://fcm.googleapis.com/a');
    r.prefs.new_message = false;
    r.badge.messages = true;
    vi.doUnmock('../send');
    vi.resetModules();
    const { watch, store } = await setup(null);
    await store.upsertSubscription(dir, r);
    const { badgeCount } = await import('../badge');
    watch.startMessagingWatch(); // registers the counters (its timer is unref'd and never fires here)
    await watch.watchOnce(dir);
    gw.list.mockResolvedValue(unread(4));
    await watch.watchOnce(dir);
    await new Promise((resolve) => setImmediate(resolve));
    expect(gw.list).toHaveBeenCalledTimes(2);
    expect(badgeCount(dir, { messages: true, reviews: false, actions: false })).toBe(4);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('a new_message-only subscription (badge.messages off) still gets the push', async () => {
    const r = rec('https://fcm.googleapis.com/a');
    r.badge.messages = false;
    const { watch, store } = await setup(null);
    await store.upsertSubscription(dir, r);
    await watch.watchOnce(dir);
    gw.list.mockResolvedValue(unread(1));
    await watch.watchOnce(dir);
    expect(types()).toEqual(['new_message']);
  });

  it('does nothing without a subscription', async () => {
    const { watch } = await setup(null);
    await watch.watchOnce(dir);
    expect(gw.statusCalls).toBe(0);
    expect(gw.list).not.toHaveBeenCalled();
  });
});

describe('watchOnce: messaging_lost', () => {
  const lost = {
    type: 'messaging_lost',
    title: 'Nachrichten getrennt',
    body: 'Die Verbindung ist getrennt – neue Nachrichten werden nicht abgerufen. Unter „Nachrichten“ neu anmelden',
    url: '/messages',
    tag: 'messaging-lost',
  };

  it('pushes messaging_lost once on ready→error', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.status = 'error';
    await watch.watchOnce(dir);
    await watch.watchOnce(dir);
    await watch.watchOnce(dir);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith(dir, lost);
  });

  it('browserless → error counts as a loss too', async () => {
    gw.status = 'browserless';
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.status = 'error';
    await watch.watchOnce(dir);
    expect(types()).toEqual(['messaging_lost']);
  });

  it('no push on ready→not_started (user stopped)', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.status = 'not_started';
    await watch.watchOnce(dir);
    expect(notify).not.toHaveBeenCalled();
  });

  it('no push when it was never usable (error right away)', async () => {
    gw.status = 'error';
    const { watch } = await setup();
    await watch.watchOnce(dir);
    expect(notify).not.toHaveBeenCalled();
  });

  it('pushes again after recovery and a second loss', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.status = 'error';
    await watch.watchOnce(dir);
    await watch.watchOnce(dir);
    gw.status = 'ready';
    await watch.watchOnce(dir);
    gw.status = 'error';
    await watch.watchOnce(dir);
    expect(types()).toEqual(['messaging_lost', 'messaging_lost']);
  });

  it('starting, logging_in and awaiting_mfa keep the previous state (no push, no reset)', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    for (const status of ['starting', 'logging_in', 'awaiting_mfa']) {
      gw.status = status;
      await watch.watchOnce(dir);
    }
    expect(notify).not.toHaveBeenCalled();
    // Still "was usable": an error after the transient states is reported.
    gw.status = 'error';
    await watch.watchOnce(dir);
    expect(types()).toEqual(['messaging_lost']);
  });

  it('a transient state after the loss does not reset it (no second push)', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.status = 'error';
    await watch.watchOnce(dir);
    gw.status = 'starting';
    await watch.watchOnce(dir);
    gw.status = 'error';
    await watch.watchOnce(dir);
    expect(types()).toEqual(['messaging_lost']);
  });

  it('renewal in progress → no push', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.status = 'error';
    gw.renewing = true;
    await watch.watchOnce(dir);
    expect(notify).not.toHaveBeenCalled();
  });

  it('renewal failed → one push (the next tick after the renewal ended decides)', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.status = 'error';
    gw.renewing = true;
    await watch.watchOnce(dir);
    gw.renewing = false;
    await watch.watchOnce(dir);
    await watch.watchOnce(dir);
    expect(types()).toEqual(['messaging_lost']);
  });

  it('an expired session found by the unread poll (renewal failed) pushes once; a poll during a renewal does not', async () => {
    const { MessagingPausedError } = await import('@/lib/messaging/protection');
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.list.mockRejectedValue(new MessagingPausedError('needs_login', 'Session abgelaufen'));
    gw.renewing = true;
    await watch.watchOnce(dir);
    expect(notify).not.toHaveBeenCalled();
    gw.renewing = false;
    await watch.watchOnce(dir);
    expect(types()).toEqual(['messaging_lost']);
    gw.status = 'not_started'; // the gateway dropped the session
    await watch.watchOnce(dir);
    expect(types()).toEqual(['messaging_lost']);
  });
});

describe('watchOnce: session ended by someone else', () => {
  it('an expiry the gateway recorded (responder hit the 401 first) pushes messaging_lost once', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.status = 'not_started';
    gw.expired = true;
    await watch.watchOnce(dir);
    await watch.watchOnce(dir);
    expect(types()).toEqual(['messaging_lost']);
  });

  it('a user-initiated stop (no expiry record) still sends nothing', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.status = 'not_started';
    await watch.watchOnce(dir);
    expect(notify).not.toHaveBeenCalled();
  });

  it('an expiry record without a usable session before (never connected) sends nothing', async () => {
    gw.status = 'not_started';
    gw.expired = true;
    const { watch } = await setup();
    await watch.watchOnce(dir);
    expect(notify).not.toHaveBeenCalled();
  });

  it('an outdated expiry record is dropped when the session is ready again, so a later user stop stays silent', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.expired = true;
    await watch.watchOnce(dir); // still ready: record discarded
    gw.status = 'not_started';
    await watch.watchOnce(dir);
    expect(notify).not.toHaveBeenCalled();
  });

  it('no push while the renewal still runs', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.status = 'not_started';
    gw.expired = true;
    gw.renewing = true;
    await watch.watchOnce(dir);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('watchOnce: rate-limit backoff', () => {
  const rateLimited = async (seconds: number | null) => {
    const { GatewayRateLimitError } = await import('@/lib/messaging/protection');
    return new GatewayRateLimitError(seconds);
  };

  it('Retry-After: no request until the window ends, then the next success clears it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.list.mockRejectedValueOnce(await rateLimited(120));
    await watch.watchOnce(dir);
    expect(gw.list).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(119_000);
    await watch.watchOnce(dir);
    expect(gw.list).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(2_000);
    gw.list.mockResolvedValue(unread(2));
    await watch.watchOnce(dir);
    expect(gw.list).toHaveBeenCalledTimes(3);
    expect(types()).toEqual(['new_message']);
    gw.list.mockResolvedValue(unread(3)); // cleared: the next tick asks at once
    await watch.watchOnce(dir);
    expect(gw.list).toHaveBeenCalledTimes(4);
  });

  it('429 without Retry-After: no own backoff, the next tick asks again', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.list.mockRejectedValueOnce(await rateLimited(null));
    await watch.watchOnce(dir);
    await watch.watchOnce(dir);
    expect(gw.list).toHaveBeenCalledTimes(3);
    expect(notify).not.toHaveBeenCalled();
  });

  it('responder rate-limit backoff running: no request, then asks again once it ended', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.rateLimitedUntil = Date.now() + 60_000;
    await watch.watchOnce(dir);
    expect(gw.list).toHaveBeenCalledTimes(1);
    gw.rateLimitedUntil = Date.now() - 1;
    await watch.watchOnce(dir);
    expect(gw.list).toHaveBeenCalledTimes(2);
  });
});

describe('watchOnce: deleted workspaces and shared state', () => {
  it('deleted workspace is skipped and its state dropped', async () => {
    const { watch } = await setup();
    const { badgeCount } = await import('../badge');
    watch.startMessagingWatch();
    gw.list.mockResolvedValue(unread(3));
    await watch.watchOnce(dir);
    expect(badgeCount(dir, { messages: true, reviews: false, actions: false })).toBe(3);
    const calls = gw.statusCalls;
    fs.rmSync(dir, { recursive: true, force: true });
    await watch.watchOnce(dir);
    expect(gw.statusCalls).toBe(calls);
    expect(badgeCount(dir, { messages: true, reviews: false, actions: false })).toBe(0);
    expect(notify).not.toHaveBeenCalled();
    fs.mkdirSync(dir);
  });

  it('a workspace that lost its last subscription drops its state too', async () => {
    const { watch, store } = await setup();
    const { badgeCount } = await import('../badge');
    watch.startMessagingWatch();
    gw.list.mockResolvedValue(unread(2));
    await watch.watchOnce(dir);
    await store.removeAllSubscriptions(dir);
    await watch.watchOnce(dir);
    expect(badgeCount(dir, { messages: true, reviews: false, actions: false })).toBe(0);
  });

  it('two imports share one watch state and one start guard (instrumentation and routes bundle separately)', async () => {
    const first = await setup();
    const { badgeCount } = await import('../badge');
    first.watch.startMessagingWatch();
    gw.list.mockResolvedValue(unread(3));
    await first.watch.watchOnce(dir);
    vi.resetModules();
    vi.doMock('../send', () => ({ notify }));
    const second = await import('../messaging-watch');
    expect(second).not.toBe(first.watch);
    const secondBadge = await import('../badge');
    expect(secondBadge.badgeCount(dir, { messages: true, reviews: false, actions: false })).toBe(3);
    second.startMessagingWatch(); // guarded: no second timer chain
    expect(badgeCount(dir, { messages: true, reviews: false, actions: false })).toBe(3);
    // the second import continues from the shared baseline: 3 → 3 is no rise
    await second.watchOnce(dir);
    expect(notify).not.toHaveBeenCalled();
  });

  it('the refusal cooldown is shared between bundles', async () => {
    const first = await import('@/lib/ka/action-cooldown');
    first.startKaActionCooldown(dir, null);
    vi.resetModules();
    const second = await import('@/lib/ka/action-cooldown');
    expect(second).not.toBe(first);
    expect(second.isKaActionBlocked(dir)).toBe(true);
    second.clearKaActionCooldown(dir);
    expect(first.isKaActionBlocked(dir)).toBe(false);
  });
});

describe('server-side badge counters', () => {
  const ALL = { messages: true, reviews: true, actions: true };

  it('sums unread, pending reviews and the actions the bot waits for', async () => {
    const { watch } = await setup();
    const { badgeCount } = await import('../badge');
    watch.startMessagingWatch();
    gw.list.mockResolvedValue(unread(2));
    await watch.watchOnce(dir);
    gw.pendingReviews = 3;
    gw.jobs.set('j1', { job_id: 'j1', workspace: dir, status: 'waiting_for_user', started_at: '2026-11-28T08:00:00Z' });
    expect(badgeCount(dir, ALL)).toBe(2 + 3 + 1);
  });

  it('a stale terminal mfa_required/login_required job does not count unless it is the latest job of the workspace', async () => {
    const { watch } = await setup();
    const { badgeCount } = await import('../badge');
    watch.startMessagingWatch();
    gw.jobs.set('old', { job_id: 'old', workspace: dir, status: 'mfa_required', started_at: '2026-11-28T08:00:00Z' });
    expect(badgeCount(dir, ALL)).toBe(1); // still the latest
    gw.jobs.set('new', { job_id: 'new', workspace: dir, status: 'completed', started_at: '2026-11-28T09:00:00Z' });
    expect(badgeCount(dir, ALL)).toBe(0);
    gw.jobs.set('other', { job_id: 'other', workspace: '/other', status: 'login_required', started_at: '2026-11-28T10:00:00Z' });
    expect(badgeCount(dir, ALL)).toBe(0);
  });

  it('waiting_for_user always counts, even for a job that is not the latest', async () => {
    const { watch } = await setup();
    const { badgeCount } = await import('../badge');
    watch.startMessagingWatch();
    gw.jobs.set('a', { job_id: 'a', workspace: dir, status: 'waiting_for_user', started_at: '2026-11-28T08:00:00Z' });
    gw.jobs.set('b', { job_id: 'b', workspace: dir, status: 'completed', started_at: '2026-11-28T09:00:00Z' });
    expect(badgeCount(dir, ALL)).toBe(1);
  });
});

describe('startMessagingWatch', () => {
  it('ticks every workspace 30 s after start, then every 10 min ± 2 min', async () => {
    vi.useFakeTimers();
    const { watch } = await setup();
    watch.startMessagingWatch();
    watch.startMessagingWatch();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(gw.statusCalls).toBe(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(gw.statusCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(7 * 60_000 + 50_000); // < 8 min after the first tick: never due
    expect(gw.statusCalls).toBe(1);
    await vi.advanceTimersByTimeAsync(4 * 60_000 + 30_000); // > 12 min: always due
    expect(gw.statusCalls).toBe(2);
  });
});

describe('watchOnce: PUSH_DISABLED', () => {
  afterEach(() => { delete process.env.PUSH_DISABLED; });

  it('makes no gateway call, no listConversations and writes nothing while push is off', async () => {
    const { watch } = await setup();
    process.env.PUSH_DISABLED = 'true';
    await watch.watchOnce(dir);
    expect(gw.statusCalls).toBe(0);
    expect(gw.list).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(dir, '.push-state.json'))).toBe(false);
  });

  it('PUSH_DISABLED=1 stops it too, and it resumes once switched on again', async () => {
    const { watch } = await setup();
    process.env.PUSH_DISABLED = '1';
    await watch.watchOnce(dir);
    expect(gw.list).not.toHaveBeenCalled();
    delete process.env.PUSH_DISABLED;
    await watch.watchOnce(dir);
    expect(gw.list).toHaveBeenCalledTimes(1);
  });
});

describe('watchOnce: cookie-less parked session', () => {
  it('a browserless/ready session without a user is neither polled nor reported as lost', async () => {
    const { watch } = await setup();
    await watch.watchOnce(dir); // usable with a user
    gw.userId = null;
    gw.status = 'browserless';
    for (let i = 0; i < 3; i++) await watch.watchOnce(dir);
    expect(gw.list).toHaveBeenCalledTimes(1);
    expect(types()).not.toContain('messaging_lost');
  });

  it('never starts as usable, so a later needs_login is no loss (no repeated "Nachrichten getrennt")', async () => {
    gw.userId = null;
    gw.status = 'browserless';
    const { MessagingPausedError } = await import('@/lib/messaging/protection');
    gw.list.mockRejectedValue(new MessagingPausedError('needs_login', 'not ready'));
    const { watch } = await setup();
    await watch.watchOnce(dir);
    gw.status = 'not_started';
    gw.expired = true;
    await watch.watchOnce(dir);
    expect(types()).toEqual([]);
  });
});

describe('log sweep', () => {
  it('a failing watch logs the reason class only, never the message', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { watch } = await setup();
    gw.statusError = Object.assign(new Error('bad users.yaml: anna@example.test $2b$10$hash'), { name: 'YAMLException' });
    await watch.watchOnce(dir);
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).toContain('YAMLException');
    expect(logged).not.toContain('anna@example.test');
    expect(logged).not.toContain('$2b$10$hash');
  });
});
