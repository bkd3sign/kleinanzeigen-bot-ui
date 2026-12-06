/**
 * The shared browser profile is free again (queue drained, login window closed): parked messaging sessions take
 * their browser back, then every sync that found the browser busy is repeated. Fire-and-forget; dynamic imports
 * avoid circular dependencies (live-sync → jobs → queue, gateway → queue).
 */
export function releaseBrowserAndRetrySync(): void {
  import('@/lib/messaging/gateway')
    .then(m => m.restartAllBrowserless())
    .catch(() => { /* messaging module absent or restart not applicable */ })
    .then(() => import('@/lib/stats/live-sync'))
    .then(m => m.retryDeferredSync())
    .catch((err) => console.warn('[browser] deferred sync retry failed:', err));
}
