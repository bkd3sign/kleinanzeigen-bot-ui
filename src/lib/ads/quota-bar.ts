// „Ausblenden“ of the quota status bar: hidden for 24 hours on this browser, then it is back.
// The blue warning and the red stop are hidden separately (a hidden warning never hides the stop). The stop can only be hidden while the
// publish protection is on and the bar does not carry the publish queue's quota stop.

import { BAR_HIDE_MS, type QuotaBucketView } from '@/lib/ads/quota-view';
import { quotaStopBody } from '@/lib/publish-queue-text';
import type { PublishQueueState } from '@/types/publish-queue';

export type BarStage = 'warn' | 'stop';

export const QUOTA_BAR_STORAGE_KEY = 'kab-quota-bar-hidden-until';
export const QUOTA_BAR_STOP_STORAGE_KEY = 'kab-quota-bar-stop-hidden-until';

const storageKey = (stage: BarStage): string => (stage === 'stop' ? QUOTA_BAR_STOP_STORAGE_KEY : QUOTA_BAR_STORAGE_KEY);

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Moment (ms) until which the bar of a stage stays hidden; 0 = not hidden. A broken or missing value means not hidden. */
export function readBarHiddenUntil(store: Store | null, stage: BarStage = 'warn'): number {
  try {
    const value = Number(store?.getItem(storageKey(stage)));
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

export const isBarHidden = (hiddenUntil: number, now: number): boolean => now < hiddenUntil;

/** Hide the bar of a stage for 24 hours from `now`; returns the moment it comes back. A store that cannot write still hides it for this page view. */
export function hideBar(store: Store | null, now: number, stage: BarStage = 'warn'): number {
  const until = now + BAR_HIDE_MS;
  try {
    store?.setItem(storageKey(stage), String(until));
  } catch {
    // private mode / full storage: hidden until the page reloads
  }
  return until;
}

export interface QuotaBarCopy {
  tone: 'info' | 'danger';
  /** Bold lead and rest of the text (same on every viewport). */
  strong: string;
  rest: string;
  /** The warning can always be hidden; the stop only while the publish protection is on and it carries no queue stop. */
  dismissible: boolean;
}

/**
 * The status bar for a bucket: null below 90 % (no bar) and for a bucket without a limit. A queue given as `queue` (its quota stop, decided
 * by `publishBanner`) always gives the red stop with the queue's numbers and its resume rule, whatever the bucket shows.
 */
export function quotaBarCopy(bucket: QuotaBucketView | null, protectionOn = false, queue?: PublishQueueState | null): QuotaBarCopy | null {
  if (queue) {
    const used = queue.quota?.used ?? queue.stop?.used ?? bucket?.used ?? null;
    const limit = queue.quota?.limit ?? queue.stop?.limit ?? bucket?.limit ?? null;
    const label = bucket?.label ? ` in ${bucket.label}` : '';
    const price = bucket?.price ?? 'eine Gebühr';
    return {
      tone: 'danger',
      strong: 'Veröffentlichen angehalten:',
      rest: ` ${used ?? '?'} von ${limit ?? '?'} kostenlosen Anzeigen${label} genutzt. Neue Anzeigen kosten ${price}, der Bot bezahlt nicht. ${quotaStopBody(queue)}`,
      dismissible: false,
    };
  }
  if (!bucket || bucket.limit === null) return null;
  const { used, limit, label, price } = bucket;
  if (bucket.stage === 'full') {
    return {
      tone: 'danger',
      strong: 'Veröffentlichen angehalten:',
      rest: ` ${used} von ${limit} kostenlosen Anzeigen in ${label} genutzt. Neue Anzeigen kosten ${price ?? 'eine Gebühr'}, der Bot bezahlt nicht.`,
      dismissible: protectionOn,
    };
  }
  if (bucket.stage !== 'warn') return null;
  const free = bucket.free ?? 0;
  return {
    tone: 'info',
    strong: `Noch ${free} ${free === 1 ? 'kostenlose Anzeige' : 'kostenlose Anzeigen'}`,
    rest: ` in ${label} (${used} von ${limit} in 30 Tagen). ${price ? `Danach kostet jede neue Anzeige ${price}.` : 'Danach wird jede neue Anzeige kostenpflichtig.'}`,
    dismissible: true,
  };
}

export interface QuotaFormHint {
  text: string;
  /** Full: „Veröffentlichen“ is blocked (visually; a tap opens the „Limit erreicht“ dialog). */
  blocked: boolean;
}

/** Hint next to the ad form's buttons: from 90 % on for a category in the limited bucket; null below and for other buckets. */
export function quotaFormHint(bucket: QuotaBucketView | null): QuotaFormHint | null {
  if (!bucket || bucket.limit === null) return null;
  if (bucket.stage === 'full') {
    return { text: `Limit erreicht – Veröffentlichen kostet ${bucket.price ?? 'extra'}, der Bot zahlt nicht`, blocked: true };
  }
  if (bucket.stage !== 'warn') return null;
  const free = bucket.free ?? 0;
  return { text: `Noch ${free} ${free === 1 ? 'kostenlose Anzeige' : 'kostenlose Anzeigen'} in ${bucket.label}`, blocked: false };
}
