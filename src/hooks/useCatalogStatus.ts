'use client';

import { useEffect, useRef, useState } from 'react';
import { loadCatalog, loadedCatalog } from '@/lib/ads/category-attributes-client';
import { requestCatalogCache } from '@/lib/pwa/catalog-cache';

/**
 * `loading`: being fetched; `ready`: loaded here and stored by the worker for offline use; `unsynced`: loaded here but the
 * worker has not stored it yet (not active yet, or it did not answer); `unsupported`: loaded here, but this page cannot run
 * a worker at all (no secure address), so nothing is stored; `missing`: not reachable (offline, never cached).
 */
export type CatalogStatus = 'loading' | 'ready' | 'unsynced' | 'unsupported' | 'missing';

/**
 * Loads the category catalog in the background when the offline form opens, so a later visit without network still has
 * categories. `ready` only once the worker confirmed storing it. Retries when the connection comes back and when another
 * worker takes control of the page, until the catalog is stored.
 */
export function useCatalogStatus(): CatalogStatus {
  const [status, setStatus] = useState<CatalogStatus>(() => (loadedCatalog() ? 'unsynced' : 'loading'));
  const [attempt, setAttempt] = useState(0);
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    let live = true;
    loadCatalog().then(
      async () => {
        const stored = await requestCatalogCache();
        if (live) setStatus(stored ? 'ready' : navigator.serviceWorker ? 'unsynced' : 'unsupported');
      },
      () => { if (live) setStatus('missing'); },
    );
    return () => { live = false; };
  }, [attempt]);

  useEffect(() => {
    const retry = () => {
      if (statusRef.current === 'ready' || statusRef.current === 'loading') return;
      if (statusRef.current === 'missing') setStatus('loading');
      setAttempt((n) => n + 1);
    };
    const container = navigator.serviceWorker;
    window.addEventListener('online', retry);
    container?.addEventListener('controllerchange', retry);
    return () => {
      window.removeEventListener('online', retry);
      container?.removeEventListener('controllerchange', retry);
    };
  }, []);

  return status;
}
