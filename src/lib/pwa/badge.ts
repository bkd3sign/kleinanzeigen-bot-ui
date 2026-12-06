import { useSyncExternalStore } from 'react';
import { DEFAULT_BADGE_SOURCES, type BadgeSources } from '@/lib/push/types';
import type { JobStatus } from '@/types/bot';

/** This device's choice what the app-icon number counts; mirrors the subscription's `badge` and works with push off. */
export const BADGE_SOURCES_KEY = 'pwa-badge-sources';
const CHANGED_EVENT = 'pwa-badge-sources-changed';

function isBadgeSources(value: unknown): value is BadgeSources {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.messages === 'boolean' && typeof v.reviews === 'boolean' && typeof v.actions === 'boolean';
}

export function readBadgeSources(): BadgeSources {
  try {
    const raw = localStorage.getItem(BADGE_SOURCES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (isBadgeSources(parsed)) return parsed;
  } catch {
    // Corrupt or blocked storage: the defaults count everything.
  }
  return DEFAULT_BADGE_SOURCES;
}

export function writeBadgeSources(sources: BadgeSources): void {
  try {
    localStorage.setItem(BADGE_SOURCES_KEY, JSON.stringify(sources));
  } catch {
    // Not persisted; the open window still follows the event below.
  }
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

// useSyncExternalStore needs a stable snapshot per content, so the parsed object is reused while the raw text is the same.
let cachedRaw: string | null | undefined;
let cachedValue: BadgeSources = DEFAULT_BADGE_SOURCES;

function snapshot(): BadgeSources {
  let raw: string | null = null;
  try { raw = localStorage.getItem(BADGE_SOURCES_KEY); } catch { /* blocked */ }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedValue = readBadgeSources();
  }
  return cachedValue;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(CHANGED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

export function useBadgeSources(): BadgeSources {
  return useSyncExternalStore(subscribe, snapshot, () => DEFAULT_BADGE_SOURCES);
}

export interface BadgeInput {
  unread: number;
  reviews: number;
  jobs: { status: JobStatus; started_at: string }[];
}

/**
 * „The bot needs me now“: paused jobs always, plus the latest job when it ended waiting for a code or a login
 * (older finished jobs with those states are stale). Same rule as the server's badge formula.
 */
export function pendingActions(jobs: BadgeInput['jobs']): number {
  let waiting = 0;
  let latest: BadgeInput['jobs'][number] | null = null;
  for (const job of jobs) {
    if (job.status === 'waiting_for_user') waiting++;
    if (!latest || job.started_at > latest.started_at) latest = job;
  }
  const ended = latest && (latest.status === 'mfa_required' || latest.status === 'login_required') ? 1 : 0;
  return waiting + ended;
}

function count(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function computeBadgeCount(input: BadgeInput, sources: BadgeSources): number {
  let total = 0;
  if (sources.messages) total += count(input.unread);
  if (sources.reviews) total += count(input.reviews);
  if (sources.actions) total += pendingActions(input.jobs);
  return total;
}
