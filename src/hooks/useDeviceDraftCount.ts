'use client';

import { useCallback, useEffect, useState } from 'react';
import { DRAFTS_CHANGED_EVENT, countDrafts } from '@/lib/pwa/draft-store';

/**
 * How many offline drafts of this user still wait on this device. Recounted when the drafts change (an upload pass
 * ended, a draft was deleted), when the worker reports a finished pass (also a background one) and when the app
 * becomes visible again — never only once on mount.
 */
export function useDeviceDraftCount(userId: string | undefined): { count: number; refresh: () => Promise<void> } {
  const [count, setCount] = useState(0);

  const refresh = useCallback(async () => {
    if (!userId) return;
    try {
      setCount(await countDrafts(userId));
    } catch {
      setCount(0); // no IndexedDB: nothing waits on this device
    }
  }, [userId]);

  useEffect(() => {
    void refresh();
    const onWorkerMessage = (event: MessageEvent<{ type?: string }>) => {
      if (event.data?.type === 'DRAFTS_CHANGED') void refresh();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    const worker = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
    window.addEventListener(DRAFTS_CHANGED_EVENT, refresh);
    document.addEventListener('visibilitychange', onVisible);
    worker?.addEventListener('message', onWorkerMessage);
    return () => {
      window.removeEventListener(DRAFTS_CHANGED_EVENT, refresh);
      document.removeEventListener('visibilitychange', onVisible);
      worker?.removeEventListener('message', onWorkerMessage);
    };
  }, [refresh]);

  return { count, refresh };
}
