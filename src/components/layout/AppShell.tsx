'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { Header } from './Header';
import { JobPill } from '@/components/bot/JobPill';
import { MobileTabBar } from './MobileTabBar';
import { PublishStatusBar } from './PublishStatusBar';
import { QuotaPublishHost } from '@/components/ads/QuotaPublishModal/QuotaPublishModal';
import { FeePublishHost } from '@/components/ads/FeePublishModal/FeePublishModal';
import { PwaHost } from '@/components/pwa/PwaHost';
import { AccountSwitchPrompt } from './AccountSwitchPrompt';
import { OfflineBanner } from '@/components/pwa/OfflineBanner';
import { AboutModalProvider } from '@/contexts/AboutModalContext';
import { useDataRevisions } from '@/hooks/useData';
import { useReloadDataAfterJobs } from '@/hooks/useReloadDataAfterJobs';
import styles from './AppShell.module.scss';

interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname();
  const mainRef = useRef<HTMLElement>(null);
  const prevPath = useRef(pathname);
  useDataRevisions();
  useReloadDataAfterJobs();

  // Re-trigger entrance animation on navigation without remounting
  useEffect(() => {
    if (pathname !== prevPath.current && mainRef.current) {
      prevPath.current = pathname;
      // A view transition already animates this navigation: a second entrance animation would run on top of it.
      if (document.documentElement.dataset.vt) return;
      const el = mainRef.current;
      el.classList.remove('animPageEnter');
      // Force reflow so removing + re-adding the class restarts the animation
      void el.offsetWidth;
      el.classList.add('animPageEnter');
    }
  }, [pathname]);

  return (
    <AboutModalProvider>
      <div className={styles.app}>
        <div className={styles.mainWrapper}>
          <OfflineBanner />
          <Header />
          <PublishStatusBar />
          <main ref={mainRef} className={`${styles.main} animPageEnter`}>{children}</main>
        </div>
        <MobileTabBar />
        <JobPill />
        <QuotaPublishHost />
        <FeePublishHost />
        <AccountSwitchPrompt />
        <PwaHost />
      </div>
    </AboutModalProvider>
  );
}
