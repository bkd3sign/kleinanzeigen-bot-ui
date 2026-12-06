/**
 * Signals between windows of the same browser profile (installed app + browser tab): only that something happened,
 * never data. Every receiver reacts on its own; a received signal is never sent on.
 */
export type TabMessage = { type: 'logout' } | { type: 'login'; userId: string } | { type: 'invalidate'; keys: string[] };

const CHANNEL_NAME = 'ka-bot';
const INVALIDATE_DEBOUNCE_MS = 500;

let sender: BroadcastChannel | null = null;
let invalidateTimer: ReturnType<typeof setTimeout> | null = null;
const pendingKeys = new Set<string>();

function senderChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  sender ??= new BroadcastChannel(CHANNEL_NAME);
  return sender;
}

export function broadcast(message: TabMessage): void {
  try {
    senderChannel()?.postMessage(message);
  } catch {
    // A closed channel must never break a login, logout or mutation.
  }
}

/** Many changes in a row become one signal; it names the query roots that changed (never their data). */
export function broadcastInvalidate(keys: readonly string[]): void {
  for (const key of keys) pendingKeys.add(key);
  clearTimeout(invalidateTimer ?? undefined);
  invalidateTimer = setTimeout(() => {
    invalidateTimer = null;
    const names = [...pendingKeys];
    pendingKeys.clear();
    if (names.length > 0) broadcast({ type: 'invalidate', keys: names });
  }, INVALIDATE_DEBOUNCE_MS);
}

function isTabMessage(data: unknown): data is TabMessage {
  if (typeof data !== 'object' || data === null || !('type' in data)) return false;
  if (data.type === 'logout') return true;
  if (data.type === 'invalidate') return 'keys' in data && Array.isArray(data.keys) && data.keys.every((key) => typeof key === 'string');
  return data.type === 'login' && 'userId' in data && typeof data.userId === 'string';
}

/** One listener per window (own channel object: a channel does not hear its own posts). Returns the unsubscribe. */
export function listenTabMessages(handler: (message: TabMessage) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const channel = new BroadcastChannel(CHANNEL_NAME);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    if (isTabMessage(event.data)) handler(event.data);
  };
  return () => channel.close();
}

/** Test hook: forget the cached sender and a pending signal. */
export function resetTabSync(): void {
  clearTimeout(invalidateTimer ?? undefined);
  invalidateTimer = null;
  pendingKeys.clear();
  sender?.close();
  sender = null;
}
