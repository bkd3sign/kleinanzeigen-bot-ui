import { buildAdList } from '@/lib/ads/ad-list';
import fs from 'fs';
import path from 'path';
import { atomicWritePrivate } from './store';

const STATE_FILE = '.push-state.json';

/** Dedup memory of the daily push checks, per workspace. */
export interface PushState {
  /** Ad id → the day (YYYY-MM-DD) the expiry push for it went out. */
  expiryNotified?: Record<string, string>;
  /** Highest GUI version an update push was sent for. */
  guiUpdateNotified?: string;
}

export function readPushState(ws: string): PushState {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(ws, STATE_FILE), 'utf-8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as PushState) : {};
  } catch {
    return {};
  }
}

/** Synchronous read → change → write (tmp + rename), like the subscription store. `fn` may mutate or return a new state. */
export function updatePushState(ws: string, fn: (state: PushState) => PushState | void): PushState {
  const current = readPushState(ws);
  const next = fn(current) ?? current;
  atomicWritePrivate(path.join(ws, STATE_FILE), JSON.stringify(next, null, 2));
  return next;
}

const EXPIRY_ENTRY_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Drops `expiryNotified` entries older than 14 days and those of ads that no longer exist; keeps
 * `guiUpdateNotified`. Returns the number of dropped entries; the file is only rewritten on a change.
 */
export function prunePushState(ws: string, now: Date): number {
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
  if (dropped > 0) updatePushState(ws, (state) => { state.expiryNotified = kept; });
  return dropped;
}
