import fs from 'fs';
import { reasonOf } from '@/lib/log/reason';
import { consumeSessionExpiry, getMessagingStatus, isSessionRenewing, listConversations } from '@/lib/messaging/gateway';
import { GatewayRateLimitError, MessagingPausedError } from '@/lib/messaging/protection';
import { countPendingReviews, rateLimitedUntil } from '@/lib/messaging/responder';
import { isQueueBusy } from '@/lib/bot/queue';
import { jobs } from '@/lib/bot/jobs';
import { isKaActionBlocked } from '@/lib/ka/action-cooldown';
import { registerBadgeSource } from './badge';
import { notify } from './send';
import { isPushDisabled } from './vapid';
import { readSubscriptions } from './store';
import { allWorkspaces } from './workspaces';
import type { PushSubscriptionRecord } from './types';

const INTERVAL_MS = 10 * 60_000;
const JITTER_MS = 2 * 60_000;
const FIRST_TICK_MS = 30_000;

interface WatchState {
  /** The session was usable on the last tick that saw a definite state; a loss is only reported from here. */
  usable: boolean;
  /** Unread count of the last successful poll; null until the first one (which only seeds, never pushes). */
  lastUnread: number | null;
  /** Epoch ms before which no unread request goes out (a `Retry-After` of Kleinanzeigen). */
  notBefore: number;
}

// Shared between the instrumentation bundle (watch) and the routes (badge): globalThis, not module scope.
interface WatchGlobals {
  states: Map<string, WatchState>;
  unread: Map<string, number>;
  started: boolean;
  timer?: ReturnType<typeof setTimeout>;
}
const g = globalThis as unknown as { __pushWatch?: WatchGlobals };
const shared = (): WatchGlobals => (g.__pushWatch ??= { states: new Map(), unread: new Map(), started: false });

function dropState(ws: string): void {
  shared().states.delete(ws);
  shared().unread.delete(ws);
}

function stateOf(ws: string): WatchState {
  const { states } = shared();
  let st = states.get(ws);
  if (!st) {
    st = { usable: false, lastUnread: null, notBefore: 0 };
    states.set(ws, st);
  }
  return st;
}

function reportLost(ws: string, st: WatchState): void {
  st.usable = false;
  notify(ws, {
    type: 'messaging_lost',
    title: 'Nachrichten getrennt',
    body: 'Die Verbindung ist getrennt – neue Nachrichten werden nicht abgerufen. Unter „Nachrichten“ neu anmelden',
    url: '/messages',
    tag: 'messaging-lost',
  });
}

/**
 * Session health from the in-memory status (no request). `starting`, `logging_in` and `awaiting_mfa` keep the previous
 * state; `not_started` (also a user-initiated stop) is no loss. An `error` right after a usable tick is reported unless
 * the token renewal is still running (its failure ends the session, so the next tick decides).
 */
function trackStatus(ws: string, st: WatchState, status: string): void {
  if (status === 'ready' || status === 'browserless') {
    st.usable = true;
    consumeSessionExpiry(ws); // a record of an earlier expiry is outdated now
  } else if (status === 'not_started') {
    // An expired login also ends in not_started (the gateway deletes the session, often on the responder's poll
    // first): the gateway's record tells it from a user stop, which stays silent.
    if (consumeSessionExpiry(ws) && st.usable && !isSessionRenewing(ws)) reportLost(ws, st);
    st.usable = false;
  } else if (status === 'error' && st.usable && !isSessionRenewing(ws)) reportLost(ws, st);
}

const wantsUnread = (subs: PushSubscriptionRecord[]): boolean => subs.some((s) => s.prefs?.new_message === true || s.badge?.messages === true);

/**
 * One unread poll. Never launches anything itself: it is skipped while a bot job or the login window owns the browser, during a refusal
 * cooldown, and whenever the gateway cannot answer (busy browser, refusal, rate limit, login in progress), none of which starts a backoff.
 * Only an expired session (the token was renewed and Kleinanzeigen still rejected it) ends the session.
 */
async function pollUnread(ws: string, st: WatchState, subs: PushSubscriptionRecord[]): Promise<void> {
  if (!wantsUnread(subs) || isQueueBusy() || isKaActionBlocked(ws)) return;
  // Kleinanzeigen asked us to wait (Retry-After) or the responder is backing off after a rate limit: no request meanwhile.
  if (Date.now() < st.notBefore || Date.now() < rateLimitedUntil(ws)) return;
  let unread: number;
  try {
    unread = (await listConversations(ws, 0, 1)).numUnreadMessages ?? 0;
  } catch (err) {
    if (err instanceof GatewayRateLimitError && err.retryAfterSeconds !== null) st.notBefore = Date.now() + err.retryAfterSeconds * 1000;
    if (err instanceof MessagingPausedError && err.reason === 'needs_login' && st.usable && !isSessionRenewing(ws)) reportLost(ws, st);
    return;
  }
  st.notBefore = 0;
  st.usable = true;
  shared().unread.set(ws, unread);
  const previous = st.lastUnread;
  st.lastUnread = unread;
  if (previous === null || unread <= previous) return;
  notify(ws, {
    type: 'new_message',
    title: 'Neue Nachricht',
    body: unread === 1 ? '1 neue Nachricht – unter „Nachrichten“ lesen und antworten' : `${unread} neue Nachrichten – unter „Nachrichten“ lesen und antworten`,
    url: '/messages',
    tag: 'new-message',
    actions: [{ action: 'reply', title: 'Antworten', url: '/messages' }],
  });
}

/** One check of a workspace: session health, then the unread count. Never throws. */
export async function watchOnce(ws: string): Promise<void> {
  try {
    if (isPushDisabled()) return; // no Kleinanzeigen request, no state write while push is off
    if (!fs.existsSync(ws)) {
      dropState(ws);
      return;
    }
    const subs = readSubscriptions(ws);
    if (subs.length === 0) {
      dropState(ws);
      return;
    }
    const st = stateOf(ws);
    const { status: raw, userId } = await getMessagingStatus(ws);
    // A parked session without a login (no user id, no cookies) never ran messaging: neither usable nor a loss.
    const status = (raw === 'ready' || raw === 'browserless') && userId === null ? 'starting' : raw;
    trackStatus(ws, st, status);
    if (status === 'ready' || status === 'browserless') await pollUnread(ws, st, subs);
  } catch (err) {
    console.warn('[push] messaging watch:', reasonOf(err));
  }
}

/** What the badge counts as "the bot needs me": paused jobs, plus the workspace's latest job when it ended waiting for a code or login. */
function pendingActions(ws: string): number {
  let waiting = 0;
  let latest: { started_at: string; status: string } | null = null;
  for (const job of jobs.values()) {
    if (job.workspace !== ws) continue;
    if (job.status === 'waiting_for_user') waiting++;
    if (!latest || job.started_at > latest.started_at) latest = job;
  }
  const ended = latest && (latest.status === 'mfa_required' || latest.status === 'login_required') ? 1 : 0;
  return waiting + ended;
}

function registerBadgeSources(): void {
  registerBadgeSource('messages', (ws) => shared().unread.get(ws) ?? 0);
  registerBadgeSource('reviews', countPendingReviews);
  registerBadgeSource('actions', pendingActions);
}

function scheduleNext(delay: number): void {
  const timer = setTimeout(async () => {
    try {
      for (const ws of allWorkspaces()) await watchOnce(ws);
    } catch (err) {
      console.warn('[push] messaging watch:', reasonOf(err));
    }
    scheduleNext(INTERVAL_MS + (Math.random() * 2 - 1) * JITTER_MS);
  }, delay);
  timer.unref?.();
  shared().timer = timer;
}

/** Start the watch once per process (instrumentation, before the production-only return). Also registers the server-side badge counters. */
export function startMessagingWatch(): void {
  const s = shared();
  if (s.started) return;
  s.started = true;
  registerBadgeSources();
  scheduleNext(FIRST_TICK_MS);
}
