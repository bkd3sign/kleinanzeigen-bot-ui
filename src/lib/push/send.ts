import { sendNotification } from 'web-push';
import { reasonOf } from '@/lib/log/reason';
import { badgeCount } from './badge';
import { isAllowedPushEndpoint } from './endpoint';
import { readSubscriptions, removeSubscription } from './store';
import { deferPush } from './deferred';
import { getVapidKeys, getVapidSubject, isPushDisabled } from './vapid';
import type { PushMessage, PushSubscriptionRecord, PushType, QuietHours } from './types';

const SEND_TIMEOUT_MS = 5000;

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** True while `now` lies inside the quiet window, evaluated in the window's own time zone. */
export function isQuietNow(q: QuietHours, now: Date): boolean {
  if (!q.enabled) return false;
  let local: number;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: q.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    local = get('hour') * 60 + get('minute');
  } catch {
    return false;
  }
  const from = minutesOf(q.from);
  const to = minutesOf(q.to);
  if (Number.isNaN(from) || Number.isNaN(to) || from === to) return false;
  return from < to ? local >= from && local < to : local >= from || local < to;
}

/** Declarative Web Push (iOS 18.4+ shows it without the SW); other browsers hand the same JSON to the SW. */
export function toDeclarativePayload(msg: PushMessage, origin: string, badge: number | null): string {
  const notification: Record<string, unknown> = {
    title: msg.title,
    body: msg.body,
    navigate: new URL(msg.url, origin).href,
    tag: msg.tag,
  };
  if (badge !== null) notification.app_badge = String(badge);
  if (msg.actions?.length) {
    notification.actions = msg.actions.map((a) => ({ action: a.action, title: a.title, navigate: new URL(a.url, origin).href }));
  }
  return JSON.stringify({ web_push: 8030, notification, type: msg.type });
}

function badgeFor(ws: string, rec: PushSubscriptionRecord): number | null {
  const s = rec.badge;
  if (!s || (!s.messages && !s.reviews && !s.actions)) return null;
  return badgeCount(ws, s);
}

function withTimeout<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('push timeout')), SEND_TIMEOUT_MS);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

export interface PushSendResult {
  delivered: number;
  /** Push service said the subscription is gone (404/410): removed from the store. */
  gone: number;
  failed: number;
}

/**
 * Whether a device wants a push type. The quota warning is switched by the device's own „Kontingent-Warnung“ setting (it has no preference row, and
 * records from before it exist never got the key); every other type by its preference.
 */
export const wantsType = (r: PushSubscriptionRecord, type: PushType): boolean => (type === 'quota_warning' ? r.quota_warn?.enabled === true : r.prefs?.[type] === true);

export interface SendPushOptions {
  /** Only this endpoint. */
  endpoint?: string;
  /** Explicit self-test: skip the type preference and the quiet window. */
  ignorePrefs?: boolean;
  /** The moment the quiet window is judged at (the flush of deferred pushes passes its own). */
  now?: Date;
}

/**
 * Send to every subscription of the workspace that wants this type (or only to `opts.endpoint`).
 * Never throws. Dead endpoints (404/410) are removed one by one through the store, which re-reads
 * the file, so a subscription added during the send survives.
 */
export async function sendPush(ws: string, msg: PushMessage, opts: SendPushOptions = {}): Promise<PushSendResult> {
  const result: PushSendResult = { delivered: 0, gone: 0, failed: 0 };
  try {
    const now = opts.now ?? new Date();
    const candidates = readSubscriptions(ws).filter((r) => isAllowedPushEndpoint(r.endpoint) && (!opts.endpoint || r.endpoint === opts.endpoint));
    const wanted = (r: PushSubscriptionRecord) => opts.ignorePrefs === true || wantsType(r, msg.type);
    const quiet = (r: PushSubscriptionRecord) => msg.bypassQuiet !== true && opts.ignorePrefs !== true && isQuietNow(r.quiet, now);
    // A deferrable message inside the quiet window waits for its end instead of being dropped.
    if (msg.deferKey) for (const r of candidates) if (wanted(r) && quiet(r)) await deferPush(ws, r.endpoint, msg);
    const targets = candidates.filter((r) => wanted(r) && !quiet(r));
    if (targets.length === 0) return result;
    const keys = await getVapidKeys();
    const vapidDetails = { subject: getVapidSubject(), publicKey: keys.publicKey, privateKey: keys.privateKey };
    const dead: string[] = [];
    await Promise.all(
      targets.map(async (rec) => {
        try {
          const payload = toDeclarativePayload(msg, rec.origin, badgeFor(ws, rec));
          await withTimeout(sendNotification({ endpoint: rec.endpoint, keys: rec.keys }, payload, { vapidDetails, timeout: SEND_TIMEOUT_MS, TTL: 3600 }));
          result.delivered++;
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            dead.push(rec.endpoint);
            result.gone++;
          } else {
            result.failed++;
            console.warn('[push]', reasonOf(err));
          }
        }
      }),
    );
    for (const endpoint of dead) await removeSubscription(ws, endpoint);
  } catch (err) {
    result.failed++;
    console.warn('[push]', reasonOf(err));
  }
  return result;
}

/** Fire-and-forget; no-op when push is disabled. */
export function notify(ws: string, msg: PushMessage): void {
  if (isPushDisabled()) return;
  sendPush(ws, msg).catch(() => {});
}
