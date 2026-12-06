// „Ausblenden“ of the quota status bar (hint/warning stage): hidden for 24 hours on this browser, then it is back.
// The stop stage (100 %) is never hidden — the caller does not offer it and does not ask here.

import { BAR_HIDE_MS, type QuotaBucketView } from '@/lib/ads/quota-view';

export const QUOTA_BAR_STORAGE_KEY = 'kab-quota-bar-hidden-until';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Moment (ms) until which the bar stays hidden; 0 = not hidden. A broken or missing value means not hidden. */
export function readBarHiddenUntil(store: Store | null): number {
  try {
    const value = Number(store?.getItem(QUOTA_BAR_STORAGE_KEY));
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

export const isBarHidden = (hiddenUntil: number, now: number): boolean => now < hiddenUntil;

/** Hide the bar for 24 hours from `now`; returns the moment it comes back. A store that cannot write still hides it for this page view. */
export function hideBar(store: Store | null, now: number): number {
  const until = now + BAR_HIDE_MS;
  try {
    store?.setItem(QUOTA_BAR_STORAGE_KEY, String(until));
  } catch {
    // private mode / full storage: hidden until the page reloads
  }
  return until;
}

export interface QuotaBarCopy {
  tone: 'warning' | 'danger';
  /** Bold lead of the long text (desktop). */
  strong: string;
  rest: string;
  /** Short text of a narrow screen. */
  shortStrong: string;
  shortRest: string;
  /** Only the warning can be hidden; the stop stays. */
  dismissible: boolean;
}

/** The status bar for a bucket: null below 90 % (no bar) and for a bucket without a limit. */
export function quotaBarCopy(bucket: QuotaBucketView | null): QuotaBarCopy | null {
  if (!bucket || bucket.limit === null) return null;
  const { used, limit, label, price } = bucket;
  const where = `${label} ${used}/${limit}`;
  if (bucket.stage === 'full') {
    return {
      tone: 'danger',
      strong: 'Veröffentlichen angehalten:',
      rest: ` ${used} von ${limit} kostenlosen Anzeigen in ${label} genutzt. Neue Anzeigen kosten ${price ?? 'eine Gebühr'}, der Bot bezahlt nicht. Entwürfe speichern geht weiter.`,
      shortStrong: 'Veröffentlichen angehalten',
      shortRest: ` – ${where}`,
      dismissible: false,
    };
  }
  if (bucket.stage !== 'warn') return null;
  const free = bucket.free ?? 0;
  return {
    tone: 'warning',
    strong: `Noch ${free} ${free === 1 ? 'kostenlose Anzeige' : 'kostenlose Anzeigen'}`,
    rest: ` in ${label} (${used} von ${limit} in 30 Tagen). ${price ? `Danach kostet jede neue Anzeige ${price}.` : 'Danach wird jede neue Anzeige kostenpflichtig.'}`,
    shortStrong: `Noch ${free} kostenlos`,
    shortRest: ` – ${where}`,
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
