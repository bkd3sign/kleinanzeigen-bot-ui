'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { AppLink } from '@/components/shared/AppLink';
import { useTransitionRouter as useRouter } from '@/hooks/useTransitionRouter';
import { ThemeSwitcher } from './ThemeSwitcher';
import { ProfileMenu } from './ProfileMenu';
import { CreateAdModal } from '@/components/ads/CreateAdModal';
import { DownloadModal } from '@/components/bot/DownloadModal';
import { BotCommandsModal } from '@/components/bot/BotCommandsModal';
import { api } from '@/lib/api/client';
import { BrandMark } from '@/components/ui/BrandMark/BrandMark';
import { Button } from '@/components/ui/Button/Button';
import { UiIcon } from '@/components/ui/UiIcon/UiIcon';
import { CountBadge } from '@/components/ui/CountBadge/CountBadge';
import { ResponderModePill } from '@/components/messages/ResponderModePill';
import { useUnreadCount } from '@/hooks/useMessages';
import { useSwipeRightClose } from '@/hooks/useSwipeRightClose';
import { useIsPhone, useOnPhoneBreakpointChange } from '@/hooks/useIsPhone';
import { CLOSE_MENU_EVENT, TOGGLE_MENU_EVENT, isSection } from '@/lib/navigation/tabs';
import styles from './Header.module.scss';

/** How long a freshly opened phone drawer ignores pointer taps. */
export const DRAWER_TAP_LOCK_MS = 400;

const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard',
  '/ads': 'Anzeigen',
  '/ads/new': 'Neue Anzeige',
  '/ads/edit': 'Anzeige bearbeiten',
  '/ads/ai': 'KI-Anzeige',
  '/bot': 'Logs',
  '/jobs': 'Logs',
  '/logs': 'Logs',
  '/admin': 'Verwaltung',
  '/account': 'Profil',
  '/settings': 'Globale Einstellungen',
  '/templates': 'Vorlagen',
  '/automation': 'Automatisierung',
  '/messages': 'Nachrichten',
};

export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  // Dialogs of the profile menu live here, outside the portaled menu, so they survive its re-mount at a breakpoint change
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [botCmdsOpen, setBotCmdsOpen] = useState(false);
  const [contactName, setContactName] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ ad_defaults?: { contact?: { name?: string } } }>('/api/system/config')
      .then((data) => {
        const name = data.ad_defaults?.contact?.name;
        if (name) setContactName(name);
      })
      .catch(() => {});
  }, []);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const actionsRef = useRef<HTMLDivElement>(null);
  const hamburgerRef = useRef<HTMLButtonElement>(null);

  const title = useMemo(() => {
    if (!pathname) return '';
    if (PAGE_TITLES[pathname]) return PAGE_TITLES[pathname];
    const prefix = Object.keys(PAGE_TITLES)
      .filter((key) => pathname.startsWith(key))
      .sort((a, b) => b.length - a.length)[0];
    return prefix ? PAGE_TITLES[prefix] : '';
  }, [pathname]);

  // Close mobile menu on route change
  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  // Sticky toasts (update hint) step aside while the menu is open: the menu is the user's action.
  useEffect(() => {
    document.body.dataset.headerMenuOpen = mobileOpen ? 'true' : 'false';
    return () => { document.body.dataset.headerMenuOpen = 'false'; };
  }, [mobileOpen]);

  // The phone tab bar's system tab opens/closes this menu
  useEffect(() => {
    const toggle = () => setMobileOpen((prev) => !prev);
    window.addEventListener(TOGGLE_MENU_EVENT, toggle);
    return () => window.removeEventListener(TOGGLE_MENU_EVENT, toggle);
  }, []);

  // Close mobile menu on outside click (the hamburger and the tab bar toggle handle their own clicks)
  useEffect(() => {
    if (!mobileOpen) return;
    const handleClick = (e: MouseEvent) => {
      const target = e.target as Element;
      if (actionsRef.current?.contains(target) || hamburgerRef.current?.contains(target)) return;
      if (target.closest('[data-menu-toggle]')) return;
      setMobileOpen(false);
    };
    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, [mobileOpen]);

  // Swipe and the menu's own close paths: the profile menu inside folds with the drawer
  const closeMenu = useCallback(() => {
    setMobileOpen(false);
    window.dispatchEvent(new Event(CLOSE_MENU_EVENT));
  }, []);
  // Crossing the phone breakpoint either way closes both menus: neither layout inherits the other's open state
  useOnPhoneBreakpointChange(closeMenu);
  const swipe = useSwipeRightClose(actionsRef, closeMenu, mobileOpen);
  const isPhone = useIsPhone();
  const drawerMode = mounted && isPhone && document.documentElement.dataset.tabbar === 'true';

  // Tap lock: a quick second tap on the tab bar's system tab lands on the drawer that just opened (the logout button
  // sits right above that tab). Pointer clicks anywhere (drawer, backdrop) are swallowed for a moment; keyboard
  // activations (detail 0) and Escape still work.
  useEffect(() => {
    if (!mobileOpen || !drawerMode) return;
    const swallow = (e: MouseEvent) => {
      if (e.detail === 0) return;
      e.stopPropagation();
      e.preventDefault();
    };
    document.addEventListener('click', swallow, true);
    const timer = setTimeout(() => document.removeEventListener('click', swallow, true), DRAWER_TAP_LOCK_MS);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('click', swallow, true);
    };
  }, [mobileOpen, drawerMode]);

  const handleCreateAd = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      setMobileOpen(false);
      setCreateModalOpen(true);
    },
    [],
  );

  // Installed app (no browser reload button): fetch the page's server data and every query again.
  const handleReload = useCallback(() => {
    setMobileOpen(false);
    router.refresh();
    void queryClient.invalidateQueries();
  }, [router, queryClient]);

  return (
    <header className={styles.header} data-app-header>
      {/* Brand group: logo + app name (always) + optional back; the page title stays for screen readers only
          (every page shows its own heading) */}
      <div className={styles.headerBrandGroup}>
        <AppLink href="/ads" className={styles.headerBrand}>
          <BrandMark size="sm" />
          <span className={styles.brandName}>Kleinanzeigen Bot UI</span>
        </AppLink>
        <h1 className="srOnly">{title}</h1>
      </div>

      {/* Mobile hamburger */}
      <Button
        ref={hamburgerRef}
        variant="ghost"
        size="iconSm"
        className={styles.headerHamburger}
        onClick={(e) => {
          e.stopPropagation();
          setMobileOpen((prev) => !prev);
        }}
        aria-label="Menu"
      >
        <UiIcon name="menu" size="lg" strokeLinejoin={null} />
      </Button>

      {/* Content scrolling up under the floating pill is blurred at the top edge (the pill itself stays sharp).
          Rendered after mount: a portal cannot be part of the server HTML. */}
      {mounted && createPortal(<div className={styles.topBlur} aria-hidden="true" />, document.body)}

      {/* Phones with the tab bar: dimmed, blurred page behind the open system menu (a tap on it closes the menu).
          Portaled to body: inside the header it would also cover the pill's own background and logo. */}
      {mobileOpen && createPortal(<div className={styles.menuBackdrop} aria-hidden="true" />, document.body)}

      {/* Header actions; the phone drawer leaves the header's stacking layer, so it covers every floating bar */}
      <BodyPortal active={drawerMode}>
      <div
        ref={actionsRef}
        className={`${styles.headerActions} ${mobileOpen ? styles.headerActionsOpen : ''}`}
        {...swipe}
      >
        {/* Create ad button */}
        <a
          href="/ads/new"
          data-app-link
          className={`${styles.headerDropdownBtn} ${styles.headerCreateAd}`}
          onClick={handleCreateAd}
        >
          <span className={styles.headerDropdownBtnIcon}>
            <UiIcon name="plusLines" bare />
          </span>
          <span className={styles.navLabel}>Anzeige erstellen</span>
        </a>

        {/* Main nav: segmented pill on desktop, plain rows in the phone menu (display: contents) */}
        <nav className={styles.navSegmented} aria-label="Bereiche">
          <AppLink
            href="/ads"
            className={`${styles.headerDropdownBtn} ${styles.navTab} ${isSection(pathname, '/ads') ? styles.navTabActive : ''}`}
            aria-current={isSection(pathname, '/ads') ? 'page' : undefined}
            onClick={() => setMobileOpen(false)}
          >
            <span className={styles.headerDropdownBtnIcon}>
              <UiIcon name="monitor" bare />
            </span>
            <span className={styles.navLabel}>Anzeigen</span>
          </AppLink>

          {/* Messages and the KI mode form one segment, split by a divider */}
          <div className={`${styles.navMessagesGroup} ${isSection(pathname, '/messages') ? styles.navMessagesGroupActive : ''}`}>
            <MessagesLink active={isSection(pathname, '/messages')} onClose={() => setMobileOpen(false)} />
            <span className={styles.navGroupDivider} aria-hidden="true" />
            <ResponderModePill className={styles.navModePill} />
          </div>

          <AppLink
            href="/dashboard"
            className={`${styles.headerDropdownBtn} ${styles.navTab} ${styles.navTabDashboard} ${isSection(pathname, '/dashboard') ? styles.navTabActive : ''}`}
            aria-current={isSection(pathname, '/dashboard') ? 'page' : undefined}
            onClick={() => setMobileOpen(false)}
          >
            <span className={styles.headerDropdownBtnIcon}>
              <UiIcon name="barChartPaths" bare />
            </span>
            <span className={styles.navLabel}>Dashboard</span>
          </AppLink>
        </nav>

        {/* Reload (installed app only; on phones with the tab bar the profile menu has the reload row) */}
        <Button
          variant="bare"
          className={`${styles.headerDropdownBtn} ${styles.headerReload}`}
          onClick={handleReload}
          aria-label="Neu laden"
        >
          <span className={styles.headerDropdownBtnIcon}>
            <UiIcon name="rotateCw" bare />
          </span>
          <span className={styles.navLabel}>Neu laden</span>
        </Button>

        {/* Theme toggle (on phones with the tab bar the drawer footer has the theme control) */}
        <ThemeSwitcher className={`${styles.headerDropdownBtn} ${styles.headerTheme}`} iconClassName={styles.headerDropdownBtnIcon} />

        {/* Profile dropdown */}
        <ProfileMenu
          onReload={handleReload}
          onClose={closeMenu}
          drawer={drawerMode}
          drawerOpen={mobileOpen}
          onDownload={() => setDownloadOpen(true)}
          onBotCommands={() => setBotCmdsOpen(true)}
          contactName={contactName}
        />
      </div>
      </BodyPortal>

      {/* Create Ad Modal */}
      <CreateAdModal open={createModalOpen} onClose={() => setCreateModalOpen(false)} />
      <DownloadModal open={downloadOpen} onClose={() => setDownloadOpen(false)} />
      <BotCommandsModal open={botCmdsOpen} onClose={() => setBotCmdsOpen(false)} />
    </header>
  );
}

/** Renders its children into <body> while `active`, inline otherwise. */
function BodyPortal({ active, children }: { active: boolean; children: React.ReactNode }) {
  return active ? createPortal(children, document.body) : <>{children}</>;
}

function MessagesLink({ active, onClose }: { active: boolean; onClose: () => void }) {
  const { data } = useUnreadCount();
  const count = data?.numUnreadMessages ?? 0;

  return (
    <AppLink
      href="/messages"
      className={`${styles.headerDropdownBtn} ${styles.navTab} ${styles.navTabGrouped} ${active ? styles.navTabCurrent : ''}`}
      aria-current={active ? 'page' : undefined}
      onClick={onClose}
    >
      <span className={styles.headerDropdownBtnIcon}>
        <UiIcon name="chat" bare />
      </span>
      <span className={styles.navLabel}>Nachrichten</span>
      <CountBadge count={count} label="ungelesene Nachrichten" tone="danger" quiet />
    </AppLink>
  );
}
