export type PushType =
  | 'action_required'
  | 'review_pending'
  | 'job_failed'
  | 'job_completed'
  | 'ad_expiring'
  | 'new_message'
  | 'messaging_lost'
  | 'gui_update'
  | 'others_alerts'
  | 'quota_warning';

export const PUSH_TYPES: readonly PushType[] = [
  'action_required',
  'review_pending',
  'job_failed',
  'job_completed',
  'ad_expiring',
  'new_message',
  'messaging_lost',
  'gui_update',
  'others_alerts',
  'quota_warning',
];

export const DEFAULT_PUSH_PREFS: Record<PushType, boolean> = {
  action_required: true,
  review_pending: true,
  job_failed: true,
  job_completed: false,
  ad_expiring: true,
  new_message: true,
  messaging_lost: true,
  gui_update: true,
  others_alerts: false,
  // Switched by the „Kontingent-Warnung ab“ choice of the device (`quota_warn`), which has no toggle row of its own.
  quota_warning: true,
};

/** Used shares of the free-ads quota a device can be warned at. */
export const QUOTA_WARN_PERCENTS = [80, 90, 95, 100] as const;
export type QuotaWarnPercent = (typeof QUOTA_WARN_PERCENTS)[number];
/** Per-device quota warning like the quiet hours: off by default, 80 % when switched on. */
export interface QuotaWarn {
  enabled: boolean;
  percent: QuotaWarnPercent;
}
export const DEFAULT_QUOTA_WARN: QuotaWarn = { enabled: false, percent: 80 };

export const ADMIN_ONLY_PUSH_TYPES: readonly PushType[] = ['gui_update', 'others_alerts'];

/** 'HH:MM' window in the device's IANA time zone; may cross midnight. */
export interface QuietHours {
  enabled: boolean;
  from: string;
  to: string;
  tz: string;
}

export const DEFAULT_QUIET_HOURS: Omit<QuietHours, 'tz'> = { enabled: false, from: '22:00', to: '07:00' };

/** Which counters feed the app-icon badge of one device. */
export interface BadgeSources {
  messages: boolean;
  reviews: boolean;
  actions: boolean;
}

export const DEFAULT_BADGE_SOURCES: BadgeSources = { messages: true, reviews: true, actions: true };

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  label: string;
  origin: string;
  created_at: string;
  prefs: Record<PushType, boolean>;
  quiet: QuietHours;
  badge: BadgeSources;
  /** Quota warning of this device; records from before the setting use the default. */
  quota_warn?: QuotaWarn;
}

export interface PushAction {
  action: string;
  title: string;
  url: string;
}

/** The badge is never part of the message: sendPush computes it per subscription. */
export interface PushMessage {
  type: PushType;
  title: string;
  body: string;
  url: string;
  tag: string;
  /** At most 2. Actions only navigate. */
  actions?: PushAction[];
  /** Deliver inside the recipient's quiet window as well. */
  bypassQuiet?: boolean;
  /**
   * Deferrable messages are not dropped inside the quiet window: they are kept per device and sent once it ends. One message per key and device,
   * the latest wins (a stop followed by its resume leaves only the resume).
   */
  deferKey?: string;
  /** A deferred stop is dropped at delivery when the stop no longer holds (`quota-stop`: the account's queue has no quota stop any more). */
  deferCheck?: { kind: 'quota-stop'; workspace: string } | { kind: 'quota-warn'; workspace: string; threshold: number };
}

/** A message that waits for the end of a device's quiet window. */
export interface DeferredPush {
  endpoint: string;
  key: string;
  msg: PushMessage;
  queuedAt: string;
}
