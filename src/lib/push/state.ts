import { buildAdList } from '@/lib/ads/ad-list';
import { getSetting, updateSetting } from '@/lib/store/settings';

const STATE_KEY = 'push.state';

/** Dedup memory of the daily push checks, per workspace. */
export interface PushState {
  /** Ad id → the day (YYYY-MM-DD) the expiry push for it went out. */
  expiryNotified?: Record<string, string>;
  /** Highest GUI version an update push was sent for. */
  guiUpdateNotified?: string;
}

export function readPushState(ws: string): PushState {
  return getSetting<PushState>(ws, STATE_KEY);
}

/** Read → change → write under the settings lock. `fn` may mutate or return a new state. */
export function updatePushState(ws: string, fn: (state: PushState) => PushState | void): Promise<PushState> {
  return updateSetting<PushState>(ws, STATE_KEY, (current) => fn(current) ?? current);
}

const EXPIRY_ENTRY_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Drops `expiryNotified` entries older than 14 days and those of ads that no longer exist; keeps
 * `guiUpdateNotified`. Returns the number of dropped entries; the settings are only rewritten on a change.
 */
export async function prunePushState(ws: string, now: Date): Promise<number> {
  const notified = readPushState(ws).expiryNotified;
  if (!notified || Object.keys(notified).length === 0) return 0;
  const existing = new Set(
    buildAdList(ws, { migrate: false }).ads.flatMap(({ item }) => (item.id ? [String(item.id)] : [])),
  );
  const keep = (id: string, day: string): boolean => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!m || !existing.has(id)) return false;
    return now.getTime() - new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() <= EXPIRY_ENTRY_MAX_AGE_MS;
  };
  const kept = Object.fromEntries(Object.entries(notified).filter(([id, day]) => keep(id, day)));
  const dropped = Object.keys(notified).length - Object.keys(kept).length;
  if (dropped > 0) await updatePushState(ws, (state) => { state.expiryNotified = kept; });
  return dropped;
}
