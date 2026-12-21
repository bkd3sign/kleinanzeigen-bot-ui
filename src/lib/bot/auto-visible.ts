import { getSetting, setSetting } from '@/lib/store/settings';

/**
 * Learned AUTO preference: once Kleinanzeigen turned the invisible browser away, AUTO starts the
 * next runs visible straight away (no failed headless attempt first). After AUTO_VISIBLE_DAYS it
 * tries invisible again, which needs less RAM/CPU; a new rejection renews the window.
 */
export const AUTO_VISIBLE_DAYS = 7;

const KEY = 'browser.autoVisibleUntil';
const DAY_MS = 24 * 60 * 60 * 1000;

/** End of the visible window, or null when AUTO runs invisible (never rejected, or expired). */
export function autoVisibleUntil(workspace: string, now: Date = new Date()): Date | null {
  const stored = getSetting<string | null>(workspace, KEY);
  const until = stored ? new Date(stored) : null;
  return until && until.getTime() > now.getTime() ? until : null;
}

/** Starts the window and returns its end. A preference that cannot be saved is only logged: the run itself is not affected. */
export async function recordHeadlessRejection(workspace: string, now: Date = new Date()): Promise<Date> {
  const until = new Date(now.getTime() + AUTO_VISIBLE_DAYS * DAY_MS);
  try {
    await setSetting(workspace, KEY, until.toISOString());
  } catch (err) {
    console.warn('[browser] visible window not saved:', err instanceof Error ? err.message : String(err));
  }
  return until;
}

export async function clearAutoVisible(workspace: string): Promise<void> {
  if (getSetting<string | null>(workspace, KEY) !== null) await setSetting(workspace, KEY, null);
}
