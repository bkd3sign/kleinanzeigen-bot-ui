export type PushType =
  | 'action_required'
  | 'review_pending'
  | 'job_failed'
  | 'job_completed'
  | 'ad_expiring'
  | 'new_message'
  | 'messaging_lost'
  | 'gui_update'
  | 'others_alerts';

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
};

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
}
