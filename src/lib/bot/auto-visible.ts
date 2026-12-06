import fs from 'fs';
import path from 'path';

/**
 * Learned AUTO preference: once Kleinanzeigen turned the invisible browser away, AUTO starts the
 * next runs visible straight away (no failed headless attempt first). After AUTO_VISIBLE_DAYS it
 * tries invisible again, which needs less RAM/CPU; a new rejection renews the window.
 */
export const AUTO_VISIBLE_DAYS = 7;

const STATE_FILE = path.join('.temp', 'browser-auto.json');
const DAY_MS = 24 * 60 * 60 * 1000;

/** End of the visible window, or null when AUTO runs invisible (never rejected, or expired). */
export function autoVisibleUntil(workspace: string, now: Date = new Date()): Date | null {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(workspace, STATE_FILE), 'utf-8')) as { visibleUntil?: unknown };
    const until = typeof data.visibleUntil === 'string' ? new Date(data.visibleUntil) : null;
    return until && until.getTime() > now.getTime() ? until : null;
  } catch {
    return null;
  }
}

export function recordHeadlessRejection(workspace: string, now: Date = new Date()): Date {
  const until = new Date(now.getTime() + AUTO_VISIBLE_DAYS * DAY_MS);
  const file = path.join(workspace, STATE_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ visibleUntil: until.toISOString() }), 'utf-8');
  return until;
}

export function clearAutoVisible(workspace: string): void {
  fs.rmSync(path.join(workspace, STATE_FILE), { force: true });
}
