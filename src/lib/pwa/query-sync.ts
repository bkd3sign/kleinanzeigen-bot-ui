import type { QueryClient } from '@tanstack/react-query';
import { broadcastInvalidate } from '@/lib/pwa/tab-sync';

/**
 * Query roots whose requests reach Kleinanzeigen (or poll anyway). They never travel between windows and never refetch
 * because of another window: each extra request there competes with bot jobs and the cooldowns (contention matrix).
 */
const SHARED_NOTHING_ROOTS = new Set(['messaging-status', 'unread-count', 'conversations', 'conversation', 'responder-status']);

/** A cache invalidation caused by a received signal must not be sent on (the signal would bounce between windows). */
const ECHO_WINDOW_MS = 2000;
const receivedAt = new Map<string, number>();

/** Sender: every invalidated query tells the other windows its root key (debounced into one signal by tab-sync). */
export function startInvalidateBroadcast(queryClient: QueryClient): () => void {
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'invalidate') return;
    const root = event.query.queryKey[0];
    if (typeof root !== 'string' || SHARED_NOTHING_ROOTS.has(root)) return;
    const received = receivedAt.get(root);
    if (received !== undefined && Date.now() - received < ECHO_WINDOW_MS) return;
    broadcastInvalidate([root]);
  });
}

/**
 * Receiver: only the named roots. A visible window refetches what it shows; a hidden one only marks the data stale, so
 * it refetches when the user comes back (focus refetch) and never costs a request meanwhile.
 */
export function applyRemoteInvalidate(queryClient: QueryClient, keys: readonly string[]): void {
  const visible = document.visibilityState === 'visible';
  for (const key of keys) {
    if (SHARED_NOTHING_ROOTS.has(key)) continue;
    receivedAt.set(key, Date.now());
    void queryClient.invalidateQueries({ queryKey: [key], refetchType: visible ? 'active' : 'none' });
  }
}

/** Test hook: forget which invalidations came from other windows. */
export function resetQuerySync(): void {
  receivedAt.clear();
}
