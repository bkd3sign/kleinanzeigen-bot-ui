import { catalogUrl } from '@/lib/ads/category-attributes-client';

/** Page → worker message that keeps the category catalog in the worker's cache; the worker answers `{ ok }` on the reply port. */
export const CACHE_CATALOG_MESSAGE = 'CACHE_CATALOG';
const REPLY_WAIT_MS = 30_000;

/**
 * Asks the app worker to store the catalog for offline use (its own fetch only caches when the page is already controlled,
 * which the first visit is not). Resolves true once the worker holds it; never throws — without a worker the answer is false.
 */
export async function requestCatalogCache(): Promise<boolean> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    // While a newer worker is installing or waiting, the active one is the outdated worker and may ignore the message:
    // answer false at once; the caller retries when the controlling worker changes.
    if (!registration?.active || registration.installing || registration.waiting) return false;
    const worker = registration.active;
    const channel = new MessageChannel();
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), REPLY_WAIT_MS);
      channel.port1.onmessage = (event: MessageEvent<{ ok?: boolean }>) => {
        clearTimeout(timer);
        resolve(event.data?.ok === true);
      };
      worker.postMessage({ type: CACHE_CATALOG_MESSAGE, url: catalogUrl() }, [channel.port2]);
    });
  } catch {
    return false;
  }
}
