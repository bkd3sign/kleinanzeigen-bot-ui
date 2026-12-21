import { ACCOUNT_CHANGED_PROMPT } from '@/lib/ka/account-prompt';
import type { SyncFailure } from '@/types/stats';

/**
 * A deferred attempt asked nothing (the browser was busy). retryDeferredSync repeats it the moment the browser is
 * free; page loads only recheck after this, so a busy browser never turns into a request loop. Open pages poll at
 * the same pace to see the server-side retry's result.
 */
export const DEFERRED_RETRY_MS = 60_000;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Shown (line and tile tooltip) as long as Kleinanzeigen was never asked. */
export const NO_SYNC_LABEL = 'Noch kein Abgleich mit Kleinanzeigen';

/** „Stand: vor 12 Min“ — how old the last Kleinanzeigen sync is; no timestamp means there was none yet. */
export function formatStand(lastUpdated: string | null, now: number = Date.now()): string {
  const written = lastUpdated ? Date.parse(lastUpdated) : NaN;
  if (Number.isNaN(written)) return NO_SYNC_LABEL;
  const age = Math.max(0, now - written);
  if (age < MINUTE_MS) return 'Stand: gerade eben';
  if (age < HOUR_MS) return `Stand: vor ${Math.floor(age / MINUTE_MS)} Min`;
  if (age < DAY_MS) return `Stand: vor ${Math.floor(age / HOUR_MS)} Std`;
  const days = Math.floor(age / DAY_MS);
  return `Stand: vor ${days} ${days === 1 ? 'Tag' : 'Tagen'}`;
}

/** Toast text for a refresh that did not bring new data. */
export function refreshFailureMessage(status: SyncFailure): string {
  switch (status) {
    case 'no-session':
    case 'expired':
      return 'Kleinanzeigen-Sitzung abgelaufen – bitte im Bot einloggen';
    case 'blocked':
      return 'Kleinanzeigen hat den Abgleich abgelehnt – später erneut versuchen';
    case 'unreachable':
      return 'Kleinanzeigen nicht erreichbar – später erneut versuchen';
    case 'deferred':
      return 'Browser gerade belegt (Bot oder Login-Fenster) – Abgleich folgt automatisch';
    case 'account_changed':
      return ACCOUNT_CHANGED_PROMPT;
  }
}
