'use client';

import { useEffect, useRef } from 'react';
import { useToast } from '@/components/ui/Toast/ToastProvider';
import { registerServiceWorker } from '@/lib/pwa/sw-client';

/** Registers the worker once per page load and offers „Neu laden“ when a newer build is waiting. Renders nothing. */
export function ServiceWorkerRegistration(): null {
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    let active = true;
    let announced = false;
    void registerServiceWorker(process.env.NEXT_PUBLIC_BUILD_ID ?? 'dev', (apply) => {
      if (!active || announced) return;
      announced = true;
      toastRef.current('info', 'Neue Version verfügbar', undefined, {
        sticky: true,
        action: { label: 'Neu laden', onClick: apply },
      });
    });
    return () => { active = false; };
  }, []);

  return null;
}
