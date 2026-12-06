import { api } from '@/lib/api/client';
import { readBadgeSources } from '@/lib/pwa/badge';
import type { BadgeSources, PushSubscriptionRecord } from '@/lib/push/types';

/** What the client sees of a stored subscription (the server never returns the keys). */
export type PublicSubscription = Omit<PushSubscriptionRecord, 'keys'>;

export interface VapidInfo {
  publicKey: string | null;
  disabled: boolean;
  /** More than one user on this server (shows the „others“ toggle to admins). */
  multiUser: boolean;
}

const PUSH_ON_PREFIX = 'pwa-push-on:';

/** Per user: a second user on the same device must never inherit „push is on“. */
export function isPushOn(userId: string): boolean {
  try {
    return localStorage.getItem(PUSH_ON_PREFIX + userId) === '1';
  } catch {
    return false;
  }
}

export function setPushOn(userId: string, on: boolean): void {
  try {
    if (on) localStorage.setItem(PUSH_ON_PREFIX + userId, '1');
    else localStorage.removeItem(PUSH_ON_PREFIX + userId);
  } catch {
    // Storage blocked: the device then simply re-checks with the server every start.
  }
}

/** Runs `task` but never waits longer than `ms` (logout must not hang on a dead network). */
export function withTimeout<T>(task: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    task.then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(undefined); },
    );
  });
}

export function pushApiAvailable(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

/** Shown in the device list, e.g. „iPhone · Safari“. */
export function deviceLabel(ua = navigator.userAgent): string {
  const os = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/.test(ua) ? 'Mac'
    : /Linux/.test(ua) ? 'Linux'
    : 'Gerät';
  const browser = /Edg\/|EdgiOS/.test(ua) ? 'Edge'
    : /OPR\//.test(ua) ? 'Opera'
    : /Firefox\/|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS/.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : '';
  return browser ? `${os} · ${browser}` : os;
}

export function urlBase64ToBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const padded = base64Url.padEnd(base64Url.length + ((4 - (base64Url.length % 4)) % 4), '=');
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function sameBytes(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a) return false;
  const left = new Uint8Array(a);
  return left.length === b.length && left.every((v, i) => v === b[i]);
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  if (!pushApiAvailable()) return undefined;
  try {
    return await navigator.serviceWorker.getRegistration();
  } catch {
    return undefined;
  }
}

export async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await registration();
  if (!reg) return null;
  try {
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function fetchVapid(): Promise<VapidInfo> {
  const res = await api.get<Partial<VapidInfo>>('/api/push/vapid-public');
  return { publicKey: res.publicKey ?? null, disabled: res.disabled === true, multiUser: res.multiUser === true };
}

export function listSubscriptions(): Promise<PublicSubscription[]> {
  return api.get<PublicSubscription[]>('/api/push/subscriptions');
}

/** Subscribes this browser with the server's key and stores the subscription for the signed-in user. */
export async function subscribeThisDevice(publicKey: string): Promise<PublicSubscription> {
  const reg = await registration();
  if (!reg) throw new Error('Der Dienst für Benachrichtigungen ist auf diesem Gerät nicht aktiv');
  let sub: PushSubscription;
  try {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(publicKey) });
  } catch {
    // Browser texts ("push service error") are English and no help: say what to do instead.
    throw new Error('Dieser Browser konnte keine Verbindung zum Push-Dienst aufbauen – bitte später erneut versuchen oder einen anderen Browser nutzen');
  }
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error('Das Gerät hat keine gültige Push-Anmeldung geliefert');
  const record = await api.post<PublicSubscription>('/api/push/subscriptions', {
    endpoint: json.endpoint,
    keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
    label: deviceLabel(),
    tz: deviceTimeZone(),
  });
  // The POST stores the defaults: this device's own choice of what the icon counts goes on top, or switching push on would reset it.
  const badge = readBadgeSources();
  try {
    await api.patch('/api/push/subscriptions', { endpoint: record.endpoint, badge });
    return { ...record, badge };
  } catch {
    // The subscription exists; the choice is applied the next time the user changes it.
    return record;
  }
}

/** Logout step: the server record goes while the token is valid, then the browser subscription. Never throws. */
export async function unsubscribeThisDevice(timeoutMs: number): Promise<void> {
  const sub = await withTimeout(currentSubscription(), timeoutMs);
  if (!sub) return;
  const token = localStorage.getItem('token');
  if (token) {
    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), timeoutMs);
    await withTimeout(
      fetch('/api/push/subscriptions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ endpoint: sub.endpoint }),
        signal: controller.signal,
      }),
      timeoutMs,
    );
    clearTimeout(abortTimer);
  }
  await withTimeout(sub.unsubscribe(), timeoutMs);
}

/**
 * Forced logouts (expired session, another window) never ran the logout cleanup: a subscription that is not this
 * user's and not switched on for them must not keep receiving the previous user's notifications.
 */
export async function reconcileDeviceOwnership(userId: string): Promise<void> {
  const sub = await currentSubscription();
  if (!sub || isPushOn(userId)) return;
  try {
    const mine = await listSubscriptions();
    if (!mine.some((r) => r.endpoint === sub.endpoint)) await sub.unsubscribe();
  } catch {
    // Push disabled or offline: nothing to decide now.
  }
}

const healing = new Map<string, Promise<void>>();

/** Push is on for this user here but the subscription is gone, unknown to the server or made for another key: renew it silently. */
export function healPushSubscription(userId: string): Promise<void> {
  if (!isPushOn(userId)) return Promise.resolve();
  const running = healing.get(userId);
  if (running) return running;
  const task = (async () => {
    try {
      const vapid = await fetchVapid();
      if (vapid.disabled || !vapid.publicKey) return;
      if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') return;
      const sub = await currentSubscription();
      const known = sub ? (await listSubscriptions()).some((r) => r.endpoint === sub.endpoint) : false;
      const keyOk = sub ? sameBytes(sub.options.applicationServerKey, urlBase64ToBytes(vapid.publicKey)) : false;
      if (sub && known && keyOk) return;
      if (sub && !keyOk) await sub.unsubscribe().catch(() => false);
      await subscribeThisDevice(vapid.publicKey);
    } catch {
      // Offline or refused: the next start tries again.
    }
  })().finally(() => { healing.delete(userId); });
  healing.set(userId, task);
  return task;
}

/** A running self-repair of this user's subscription: logout waits for it, or its POST would land after the cleanup. */
export function waitForHeal(userId: string): Promise<void> {
  return healing.get(userId) ?? Promise.resolve();
}

export type { BadgeSources };
