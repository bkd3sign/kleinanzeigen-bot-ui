/** Storage rules of the install hint: shown from the second day of use on, snoozed 14 days, or never again. */
const VISITS_KEY = 'pwa-visits';
const SNOOZE_KEY = 'pwa-install-hint-snooze-until';
const DISMISSED_KEY = 'pwa-install-hint-dismissed';

export const SNOOZE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

interface Visits {
  count: number;
  /** Local calendar day of the last counted visit, `YYYY-MM-DD`. */
  last: string;
}

function dayKey(now: number): string {
  const d = new Date(now);
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

function readVisits(): Visits {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(VISITS_KEY) ?? 'null');
    if (typeof parsed === 'object' && parsed !== null && 'count' in parsed && 'last' in parsed
      && typeof parsed.count === 'number' && typeof parsed.last === 'string') {
      return { count: parsed.count, last: parsed.last };
    }
  } catch {
    // Corrupt or blocked storage counts as a first visit.
  }
  return { count: 0, last: '' };
}

/** Counts this visit once per local day; returns the total. */
export function recordVisit(now = Date.now()): number {
  const visits = readVisits();
  const today = dayKey(now);
  if (visits.last === today) return visits.count;
  const next: Visits = { count: visits.count + 1, last: today };
  try {
    localStorage.setItem(VISITS_KEY, JSON.stringify(next));
  } catch {
    // Not persisted: the hint then simply never reaches its second visit.
  }
  return next.count;
}

export function shouldShowInstallHint(now = Date.now()): boolean {
  try {
    if (localStorage.getItem(DISMISSED_KEY) === '1') return false;
    const until = Number(localStorage.getItem(SNOOZE_KEY) ?? 0);
    if (Number.isFinite(until) && now < until) return false;
  } catch {
    return false;
  }
  return readVisits().count >= 2;
}

export function snoozeInstallHint(now = Date.now()): void {
  try { localStorage.setItem(SNOOZE_KEY, String(now + SNOOZE_DAYS * DAY_MS)); } catch { /* shown again next time */ }
}

export function dismissInstallHint(): void {
  try { localStorage.setItem(DISMISSED_KEY, '1'); } catch { /* shown again next time */ }
}
