'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui';
import { useAuth } from '@/hooks/useAuth';
import { DRAFT_SYNC_TAG, countDrafts, uploadDraftsNow } from '@/lib/pwa/draft-store';
import { draftUploadToast } from '@/lib/pwa/draft-upload-toast';

/** Coming back to the app within this time of the last pass does not start another one. */
export const UPLOAD_THROTTLE_MS = 30_000;

/** Lets the browser run the upload later even with the app closed (Android Chrome); other browsers have no Background Sync. */
async function registerBackgroundSync(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    const sync = (registration as (ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } }) | undefined)?.sync;
    if (sync) await sync.register(DRAFT_SYNC_TAG);
  } catch {
    // Refused (permission, private mode): the next start, „online“ or the button uploads instead.
  }
}

/**
 * Starts the upload of this device's offline drafts: on app start, when the connection returns and when the app
 * becomes visible again (30 s throttle). The worker does the work; a toast reports what an automatic pass changed.
 */
export function useDraftUploadTrigger(): void {
  const { user } = useAuth();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const userId = user?.id;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    if (!userId) return;
    let running = false;
    let cancelled = false;
    let lastStart = 0;
    let askedForLogin = false;

    const pass = async () => {
      if (running) return;
      running = true;
      // Only a pass that actually reached the server counts against the throttle: offline or
      // logged-out passes must not block the pass that fires when the connection returns.
      let reachedServer = false;
      try {
        if ((await countDrafts(userId)) === 0) { lastStart = Date.now(); return; }
        lastStart = Date.now();
        void registerBackgroundSync();
        const result = await uploadDraftsNow();
        if (result.pending || result.unavailable) return;
        reachedServer = true;
        // A pass of an effect that already ended (StrictMode's remount, another user) reports nothing: the new one shares the run and reports it.
        if (cancelled) return;
        // Automatic passes stay quiet unless something happened; one sign-in hint per session is enough.
        if (result.needsLogin) {
          if (!askedForLogin) toastRef.current('info', 'Zum Hochladen der Offline-Entwürfe bitte anmelden');
          askedForLogin = true;
        } else if (result.uploaded > 0) {
          void queryClient.invalidateQueries({ queryKey: ['ads', 'offline-drafts'] });
          toastRef.current('success', `${result.uploaded} ${result.uploaded === 1 ? 'Offline-Entwurf' : 'Offline-Entwürfe'} hochgeladen`);
        } else if (result.failed > 0) {
          const { type, message } = draftUploadToast(result);
          toastRef.current(type, message);
        }
      } catch {
        // IndexedDB unavailable (private mode): nothing to upload from here.
      } finally {
        // An unsuccessful pass (offline, no worker, needsLogin) frees the throttle right away.
        if (!reachedServer) lastStart = 0;
        running = false;
      }
    };

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastStart < UPLOAD_THROTTLE_MS) return;
      void pass();
    };

    // Right after „Neu laden“ no worker controls the page yet (the new one takes over from the
    // next load on): the pass comes back `unavailable` and no event would ever re-run it while
    // the app stays open. The worker taking control is exactly that missing trigger.
    const onControllerChange = () => { if (!cancelled) void pass(); };
    navigator.serviceWorker?.addEventListener?.('controllerchange', onControllerChange);

    void pass();
    window.addEventListener('online', pass);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener('online', pass);
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener?.('controllerchange', onControllerChange);
    };
  }, [userId, queryClient]);
}
