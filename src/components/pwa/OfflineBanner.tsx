'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useOnline } from '@/hooks/useOnline';
import { SystemBanner } from '@/components/ui/SystemBanner/SystemBanner';
import styles from '@/components/ui/SystemBanner/SystemBanner.module.scss';

/** A thin bar while the device has no connection; the link leads to the page that works without a server. */
export function OfflineBanner() {
  const online = useOnline();
  useEffect(() => {
    document.documentElement.dataset.offline = online ? 'false' : 'true';
    return () => { document.documentElement.dataset.offline = 'false'; };
  }, [online]);
  if (online) return null;
  return (
    <SystemBanner>
      <Link href="/offline-draft" className={styles.link}>Keine Verbindung – Offline-Entwurf anlegen</Link>
    </SystemBanner>
  );
}
