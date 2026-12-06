import { confirmLeave } from '@/lib/navigation/leave-guard';
import { reloadPage } from '@/lib/pwa/reload';
import { SHARE_CACHE } from '@/lib/pwa/share-inbox';

/** Build id the worker at `scriptURL` (…/sw.js?build=<id>) carries; '' when the param is missing. */
function buildOf(scriptUrl: string | undefined): string {
  if (!scriptUrl) return '';
  try {
    // scriptURL is absolute in browsers; a test stub may pass a relative one, so resolve against the origin.
    return new URL(scriptUrl, 'https://stub.invalid/').searchParams.get('build') ?? '';
  } catch {
    return '';
  }
}

export function isPwaSupported(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator;
}

/** `PWA_DISABLED` on the server; a failing request must never block the app, so it counts as „enabled“. */
async function isDisabledByServer(): Promise<boolean> {
  try {
    const res = await fetch('/api/system/pwa-config', { cache: 'no-store' });
    if (!res.ok) return false;
    const body: unknown = await res.json();
    return typeof body === 'object' && body !== null && 'disabled' in body && body.disabled === true;
  } catch {
    return false;
  }
}

async function removeEverything(): Promise<void> {
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map((r) => r.unregister()));
  if (typeof caches !== 'undefined') {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
  }
}

/** Asks the leave guard first (a dirty form must not be lost), then lets the waiting worker take over and reloads.
 * The registration is read at click time: a closure over an earlier `waiting` would target a stale worker
 * when a second deploy replaced it while the toast sat open, and a plain reload would never activate it. */
function createApply(registration: ServiceWorkerRegistration): () => void {
  return () => {
    void confirmLeave().then((proceed) => {
      if (!proceed) return;
      // The icon must not keep the number of the session that just ended: the reload recomputes it.
      syncAppBadge(0);
      const waiting = registration.waiting;
      // Another tab already applied this update: nothing is waiting any more, so no controllerchange will come.
      if (!waiting || waiting.state !== 'installed') {
        reloadPage();
        return;
      }
      // Stage 1: the clean handover. Some engines (iOS Safari) never fire controllerchange even
      // after SKIP_WAITING; the timer below advances to the next stage instead of reloading blindly.
      let stage = 0;
      let timer: number | undefined;
      const next = () => {
        stage += 1;
        if (stage === 1) {
          // Stage 2: re-check for a fresher waiting worker and skip it directly.
          void registration.update().catch(() => {});
          timer = window.setTimeout(next, 4000);
          return;
        }
        // Stage 3: the waiting worker never takes over (WebKit bug in installed PWAs): drop the
        // registration so the reload registers and activates the new worker from scratch.
        void registration.unregister().finally(() => reloadPage());
      };
      timer = window.setTimeout(next, 4000);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        window.clearTimeout(timer);
        reloadPage();
      }, { once: true });
      waiting.postMessage({ type: 'SKIP_WAITING' });
    });
  };
}

export async function registerServiceWorker(
  buildId: string,
  onUpdateReady: (apply: () => void) => void,
): Promise<ServiceWorkerRegistration | null> {
  if (!isPwaSupported()) return null;

  if (await isDisabledByServer()) {
    try { await removeEverything(); } catch { /* nothing registered, nothing to clean */ }
    return null;
  }

  let registered: ServiceWorkerRegistration | undefined;
  try {
    registered = await navigator.serviceWorker.register(`/sw.js?build=${encodeURIComponent(buildId)}`, { scope: '/' });
  } catch {
    return null;
  }
  // A blocked or stubbed worker API (automation with serviceWorkers: 'block', extensions) resolves to nothing.
  if (!registered) return null;
  const registration = registered;
  const buildIdOf = (worker: ServiceWorker | null) => buildOf(worker?.scriptURL);
  // Only a waiting worker of a DIFFERENT build is an update. iOS can leave a same-build worker
  // waiting forever (skipWaiting does not fire controllerchange there); announcing it would
  // re-show the toast after every reload — the loop the user saw on his iPhone.
  const announce = () => {
    const waiting = registration.waiting;
    if (!waiting || !navigator.serviceWorker.controller) return;
    if (buildIdOf(waiting) === buildId) return;
    onUpdateReady(createApply(registration));
  };
  if (registration.waiting) announce();

  registration.addEventListener('updatefound', () => {
    const installing = registration.installing;
    if (!installing) return;
    installing.addEventListener('statechange', () => {
      // No controller = the very first install: nothing to update, nothing to ask.
      if (installing.state === 'installed') announce();
    });
  });

  // A page that was open while another window installed a newer build never saw `updatefound`: look again
  // whenever it comes back into view. (The caller announces once.)
  const recheck = () => {
    if (document.visibilityState !== 'hidden') announce();
  };
  document.addEventListener('visibilitychange', recheck);
  window.addEventListener('focus', recheck);
  return registration;
}

/** Signed-out cleanup: drops what a user's session left in the browser; the shared static cache stays. */
export async function clearUserCaches(): Promise<void> {
  if (typeof caches === 'undefined') return;
  await caches.delete(SHARE_CACHE);
}

interface BadgeNavigator {
  setAppBadge?: (count?: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
}

/** The number on the app icon (installed app only); 0 clears it. Silently nothing where the Badging API is missing. */
export function syncAppBadge(count: number): void {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & BadgeNavigator;
  try {
    const result = count > 0 ? nav.setAppBadge?.(count) : nav.clearAppBadge?.();
    result?.catch(() => {});
  } catch {
    // Unsupported or not allowed in this context.
  }
}
