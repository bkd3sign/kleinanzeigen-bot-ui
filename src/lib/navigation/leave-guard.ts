import { showConfirm } from '@/components/ui/Modal/Modal';

/**
 * One registry for "this page holds unsaved input". Every way out (link click, router push, logout,
 * the browser's back button, reload) asks `confirmLeave()` first, so there is a single prompt and one answer.
 */

export interface LeaveCopy {
  title: string;
  message: string;
}

const DEFAULT_COPY: LeaveCopy = { title: 'Änderungen verwerfen?', message: 'Deine Eingaben auf dieser Seite gehen verloren.' };

interface Guard {
  isDirty: () => boolean;
  /** Prompt text for the situation this page is in right now; the default copy when it returns nothing. */
  copy?: () => LeaveCopy | undefined;
}

const guards = new Set<Guard>();
/** „Verwerfen“ or a finished save: the next navigation passes until a page registers again. */
let released = false;
let pending: Promise<boolean> | null = null;
/** The history entry the guard pushed on top of the page is the current one (see `useLeaveGuard`). */
let sentinelOnTop = false;
const rearmListeners = new Set<() => void>();

/** Register a page; returns the unregister function. A new page starts guarded again. */
export function registerLeaveGuard(isDirty: () => boolean, copy?: () => LeaveCopy | undefined): () => void {
  const guard: Guard = { isDirty, copy };
  guards.add(guard);
  released = false;
  return () => { guards.delete(guard); };
}

function dirtyGuards(): Guard[] {
  if (released) return [];
  return [...guards].filter((g) => g.isDirty());
}

export function isLeaveGuardDirty(): boolean {
  return dirtyGuards().length > 0;
}

/** True when nothing is dirty; otherwise asks, and on „Verwerfen“ releases the guard so the following navigation passes. */
export function confirmLeave(): Promise<boolean> {
  const dirty = dirtyGuards();
  if (dirty.length === 0) return Promise.resolve(true);
  if (pending) return pending;
  const { title, message } = dirty.map((g) => g.copy?.()).find((c) => c) ?? DEFAULT_COPY;
  pending = showConfirm(title, message, 'Verwerfen', 'Weiterbearbeiten')
    .then((discard) => {
      if (discard) released = true;
      return discard;
    })
    .finally(() => { pending = null; });
  return pending;
}

/** The page is leaving on purpose (saved, published, deleted, handed over): no prompt for the navigation that follows. */
export function releaseLeaveGuard(): void {
  released = true;
}

/**
 * The page was not left after all: the input is still on screen, so the guard asks again from now on.
 * `navigating`: a same-page navigation is under way (its entry replaced the guard's); `useLeaveGuard`
 * restores the entry once the new location has committed and the page is still mounted and dirty.
 */
export function rearmLeaveGuard(navigating = false): void {
  released = false;
  if (navigating) for (const listener of rearmListeners) listener();
}

/** `useLeaveGuard` hears about a same-page navigation that re-armed the guard. */
export function onLeaveRearm(listener: () => void): () => void {
  rearmListeners.add(listener);
  return () => { rearmListeners.delete(listener); };
}

export function setLeaveSentinel(onTop: boolean): void {
  sentinelOnTop = onTop;
}

export function isLeaveSentinelOnTop(): boolean {
  return sentinelOnTop;
}

/** Read and clear the flag: a navigation that starts from the sentinel entry replaces it instead of stacking on it. */
export function takeLeaveSentinel(): boolean {
  const was = sentinelOnTop;
  sentinelOnTop = false;
  return was;
}
