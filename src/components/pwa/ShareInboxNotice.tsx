'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useToast } from '@/components/ui';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { pendingSharedId, takeShareError } from '@/lib/pwa/share-inbox';

/** The two pages that read a share; everywhere else a waiting share is pointed out once. */
const CONSUMER_PAGES = ['/ads/new', '/ads/ai'];

/** Photos or text shared to the app that nobody picked up yet (the editor was left or never opened): one toast with a way in. */
export function ShareInboxNotice() {
  const pathname = usePathname();
  const router = useGuardedRouter();
  const { toast } = useToast();
  const notified = useRef(new Set<string>());

  // The service worker refused the share (too large / too long): say why, once, wherever the redirect landed.
  useEffect(() => {
    const reason = takeShareError();
    if (reason) toast('error', reason);
    // Once per page load; toast identity must not retrigger it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (CONSUMER_PAGES.some((page) => pathname === page)) return;
    let cancelled = false;
    void pendingSharedId().then((id) => {
      if (cancelled || !id || notified.current.has(id)) return;
      notified.current.add(id);
      toast('info', 'Geteilte Fotos oder Text warten auf eine Anzeige.', 15000, {
        action: { label: 'Anzeige erstellen', onClick: () => router.push(`/ads/new?shared=${encodeURIComponent(id)}`) },
      });
    });
    return () => { cancelled = true; };
    // router/toast identities change without the situation changing; the notified set prevents repeats.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  return null;
}
