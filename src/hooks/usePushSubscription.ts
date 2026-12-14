'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';
import { readBadgeSources, writeBadgeSources } from '@/lib/pwa/badge';
import { isStandalone } from '@/lib/pwa/install-prompt';
import { canUsePush, detectPlatform, isTouchMac } from '@/lib/pwa/platform';
import {
  currentSubscription,
  deviceTimeZone,
  fetchVapid,
  healPushSubscription,
  isPushOn,
  listSubscriptions,
  pushApiAvailable,
  setPushOn,
  subscribeThisDevice,
  type PublicSubscription,
} from '@/lib/pwa/push-device';
import {
  DEFAULT_PUSH_PREFS,
  DEFAULT_QUOTA_WARN,
  DEFAULT_QUIET_HOURS,
  type BadgeSources,
  type PushType,
  type QuietHours,
  type QuotaWarn,
} from '@/lib/push/types';

export type PushState = 'unsupported' | 'insecure' | 'disabled' | 'denied' | 'off' | 'on';

export interface PushDevice {
  endpoint: string;
  label: string;
  created_at: string;
  current: boolean;
}

export interface PushSubscriptionApi {
  /** False until the first check finished (the section shows nothing before). */
  ready: boolean;
  state: PushState;
  /** More than one user on the server: admins may ask for others' failures. */
  multiUser: boolean;
  prefs: Record<PushType, boolean>;
  quiet: QuietHours;
  badge: BadgeSources;
  quotaWarn: QuotaWarn;
  devices: PushDevice[];
  enable: () => Promise<void>;
  disable: () => Promise<void>;
  setPref: (type: PushType, on: boolean) => Promise<void>;
  setQuiet: (quiet: QuietHours) => Promise<void>;
  setBadge: (badge: BadgeSources) => Promise<void>;
  setQuotaWarn: (share: QuotaWarn) => Promise<void>;
  sendTest: () => Promise<void>;
  removeDevice: (endpoint: string) => Promise<void>;
}

const defaultQuiet = (): QuietHours => ({ ...DEFAULT_QUIET_HOURS, tz: deviceTimeZone() });

/** This browser's notification settings: what is switched on here, the per-device choices and the user's other devices. */
export function usePushSubscription(): PushSubscriptionApi {
  const { user } = useAuth();
  const userId = user?.id;
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<PushState>('off');
  const [multiUser, setMultiUser] = useState(false);
  const [prefs, setPrefs] = useState<Record<PushType, boolean>>({ ...DEFAULT_PUSH_PREFS });
  const [quiet, setQuietState] = useState<QuietHours>(defaultQuiet);
  const [badge, setBadgeState] = useState<BadgeSources>(readBadgeSources);
  const [quotaWarn, setQuotaWarnState] = useState<QuotaWarn>(DEFAULT_QUOTA_WARN);
  const [devices, setDevices] = useState<PushDevice[]>([]);
  const endpointRef = useRef<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  /** Mirrors the server records of this user into state; `current` marks this browser's subscription. */
  const applyRecords = useCallback(async (records: PublicSubscription[]): Promise<PublicSubscription | undefined> => {
    const sub = await currentSubscription();
    const mine = sub ? records.find((r) => r.endpoint === sub.endpoint) : undefined;
    endpointRef.current = mine?.endpoint ?? null;
    if (!mounted.current) return mine;
    setDevices(records.map((r) => ({ endpoint: r.endpoint, label: r.label, created_at: r.created_at, current: r.endpoint === mine?.endpoint })));
    if (mine) {
      setPrefs({ ...DEFAULT_PUSH_PREFS, ...mine.prefs });
      setQuietState(mine.quiet);
      setBadgeState(mine.badge);
      setQuotaWarnState(mine.quota_warn ?? DEFAULT_QUOTA_WARN);
      // The app icon follows this device's choice, also when push is switched off later.
      writeBadgeSources(mine.badge);
    }
    return mine;
  }, []);

  const reload = useCallback(async (): Promise<PublicSubscription | undefined> => {
    try {
      return await applyRecords(await listSubscriptions());
    } catch {
      return undefined;
    }
  }, [applyRecords]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    (async () => {
      const secure = typeof window !== 'undefined' && window.isSecureContext;
      const platform = detectPlatform(navigator.userAgent, isStandalone(), isTouchMac());
      const can = canUsePush(platform, secure, pushApiAvailable());
      if (!can.ok) {
        setState(can.reason === 'insecure' ? 'insecure' : 'unsupported');
        setReady(true);
        return;
      }
      try {
        const vapid = await fetchVapid();
        if (cancelled) return;
        setMultiUser(vapid.multiUser);
        if (vapid.disabled) {
          setState('disabled');
          setReady(true);
          return;
        }
      } catch {
        // Offline: show what the device knows locally.
      }
      if (Notification.permission === 'denied') {
        setPushOn(userId, false);
        setState('denied');
        setReady(true);
        return;
      }
      // Self-healing: switched on here, but the subscription is gone, unknown to the server or for another key.
      await healPushSubscription(userId);
      const mine = await reload();
      if (cancelled) return;
      setState(isPushOn(userId) && mine ? 'on' : 'off');
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, [userId, reload]);

  const enable = useCallback(async () => {
    if (!userId) return;
    const permission = await Notification.requestPermission();
    if (permission === 'denied') {
      setState('denied');
      return;
    }
    if (permission !== 'granted') return;
    const vapid = await fetchVapid();
    if (vapid.disabled || !vapid.publicKey) {
      setState('disabled');
      return;
    }
    await subscribeThisDevice(vapid.publicKey);
    setPushOn(userId, true);
    await reload();
    setState('on');
  }, [userId, reload]);

  const removeLocal = useCallback(async (): Promise<void> => {
    const sub = await currentSubscription();
    if (!sub) return;
    try {
      await api.delete('/api/push/subscriptions', { endpoint: sub.endpoint });
    } catch {
      // The server record then expires with its first failed delivery; the browser side must go anyway.
    }
    await sub.unsubscribe().catch(() => false);
  }, []);

  const disable = useCallback(async () => {
    if (userId) setPushOn(userId, false);
    await removeLocal();
    endpointRef.current = null;
    setState('off');
    await reload();
  }, [userId, removeLocal, reload]);

  const patch = useCallback(async (body: Record<string, unknown>): Promise<void> => {
    const endpoint = endpointRef.current;
    if (!endpoint) throw new Error('Benachrichtigungen sind auf diesem Gerät nicht eingeschaltet');
    await api.patch('/api/push/subscriptions', { endpoint, ...body });
  }, []);

  const setPref = useCallback(async (type: PushType, on: boolean) => {
    const before = prefs;
    setPrefs({ ...before, [type]: on });
    try {
      await patch({ prefs: { [type]: on } });
    } catch (error) {
      setPrefs(before);
      throw error;
    }
  }, [prefs, patch]);

  const setQuiet = useCallback(async (next: QuietHours) => {
    const before = quiet;
    setQuietState(next);
    try {
      await patch({ quiet: { enabled: next.enabled, from: next.from, to: next.to, tz: next.tz || deviceTimeZone() } });
    } catch (error) {
      setQuietState(before);
      throw error;
    }
  }, [quiet, patch]);

  const setBadge = useCallback(async (next: BadgeSources) => {
    const before = badge;
    setBadgeState(next);
    // Local first: the number on the icon follows at once and also without push.
    writeBadgeSources(next);
    if (!endpointRef.current) return;
    try {
      await patch({ badge: next });
    } catch (error) {
      setBadgeState(before);
      writeBadgeSources(before);
      throw error;
    }
  }, [badge, patch]);

  const setQuotaWarn = useCallback(async (next: QuotaWarn) => {
    const before = quotaWarn;
    setQuotaWarnState(next);
    try {
      await patch({ quota_warn: next });
    } catch (error) {
      setQuotaWarnState(before);
      throw error;
    }
  }, [quotaWarn, patch]);

  const sendTest = useCallback(async () => {
    const endpoint = endpointRef.current;
    if (!endpoint) throw new Error('Benachrichtigungen sind auf diesem Gerät nicht eingeschaltet');
    try {
      await api.post('/api/push/test', { endpoint });
    } catch (error) {
      // 410: the push service no longer knows this device and the server dropped it; start clean so „Aktivieren“ works again.
      if (error instanceof ApiError && error.status === 410) {
        endpointRef.current = null;
        if (userId) setPushOn(userId, false);
        const sub = await currentSubscription();
        await sub?.unsubscribe().catch(() => false);
        await reload();
        setState('off');
      }
      throw error;
    }
  }, [userId, reload]);

  const removeDevice = useCallback(async (endpoint: string) => {
    if (endpoint === endpointRef.current) {
      await disable();
      return;
    }
    await api.delete('/api/push/subscriptions', { endpoint });
    await reload();
  }, [disable, reload]);

  return { ready, state, multiUser, prefs, quiet, badge, quotaWarn, devices, enable, disable, setPref, setQuiet, setBadge, setQuotaWarn, sendTest, removeDevice };
}
