'use client';

import { useEffect } from 'react';

/**
 * Keeps the screen on while `active` (VNC login, MFA code entry on a phone). Where the Screen Wake Lock API is
 * missing nothing happens. The browser drops the lock when the tab is hidden, so it is requested again on return.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof navigator === 'undefined' || !navigator.wakeLock) return;
    let sentinel: WakeLockSentinel | null = null;
    let stopped = false;

    const request = async (): Promise<void> => {
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (stopped) { void lock.release().catch(() => undefined); return; }
        sentinel = lock;
      } catch {
        // Refused (battery saver, hidden tab): the screen may dim, nothing else breaks.
      }
    };
    const onVisible = (): void => {
      if (document.visibilityState === 'visible' && (!sentinel || sentinel.released)) void request();
    };

    void request();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisible);
      void sentinel?.release().catch(() => undefined);
    };
  }, [active]);
}
