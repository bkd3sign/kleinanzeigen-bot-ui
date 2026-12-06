'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AppLink } from '@/components/shared/AppLink';
import { Button } from '@/components/ui/Button/Button';
import { UiIcon, type UiIconName } from '@/components/ui';
import { CreateAdModal } from '@/components/ads/CreateAdModal';
import { useUnreadCount } from '@/hooks/useMessages';
import { MOBILE_TABS, tabForPath, TOGGLE_MENU_EVENT, type TabId } from '@/lib/navigation/tabs';
import styles from './MobileTabBar.module.scss';

// Same glyphs as the header nav and the profile menu („Einstellungen“ = System)
const ICONS: Record<TabId, UiIconName> = {
  ads: 'monitor',
  dashboard: 'barChartPaths',
  messages: 'chat',
  system: 'settings',
};

/**
 * iOS-style tab bar for phones (≤560px, CSS), the same on every page (user decision: detail screens keep it too).
 * While mounted it sets `html[data-tabbar]`, which lifts every bottom-fixed layer above it (--bottom-inset in tokens.css).
 */
export function MobileTabBar() {
  const pathname = usePathname() ?? '';
  const { data } = useUnreadCount();
  const unread = data?.numUnreadMessages ?? 0;
  const active = tabForPath(pathname);
  // Centre „+“ opens the same create dialog as „Anzeige erstellen“ in the header
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.tabbar = 'true';
    return () => { delete root.dataset.tabbar; };
  }, []);

  const renderTab = (tab: (typeof MOBILE_TABS)[number]) => {
    const content = (
      <>
        <span className={styles.icon}>
          <UiIcon name={ICONS[tab.id]} size={20} strokeWidth={1.6} />
          {tab.id === 'messages' && unread > 0 && (
            <span className={styles.badge} aria-label={`${unread} ungelesen`}>{unread > 99 ? '99+' : unread}</span>
          )}
        </span>
        <span className={styles.label}>{tab.label}</span>
      </>
    );
    const className = `${styles.tab} ${active === tab.id ? styles.tabActive : ''}`;
    // „System“ opens the header menu (profile, settings, logs, theme …) instead of navigating
    if (tab.id === 'system') {
      return (
        <Button key={tab.id} variant="bare" className={className} data-menu-toggle onClick={() => window.dispatchEvent(new Event(TOGGLE_MENU_EVENT))}>
          {content}
        </Button>
      );
    }
    return (
      <AppLink key={tab.id} href={tab.href} className={className} aria-current={active === tab.id ? 'page' : undefined}>
        {content}
      </AppLink>
    );
  };

  return (
    <>
      <nav className={styles.tabbar} aria-label="Hauptnavigation" data-app-tabbar>
        {MOBILE_TABS.slice(0, 2).map(renderTab)}
        <Button variant="bare" className={styles.tab} onClick={() => setCreateOpen(true)} aria-label="Anzeige erstellen">
          <span className={styles.createIcon}>
            <UiIcon name="plusLines" size={18} strokeWidth={2.2} strokeLinejoin={null} />
          </span>
        </Button>
        {MOBILE_TABS.slice(2).map(renderTab)}
      </nav>
      <CreateAdModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </>
  );
}
