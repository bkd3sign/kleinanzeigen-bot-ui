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
import { BrandMark } from '@/components/ui/BrandMark/BrandMark';
import { Button } from '@/components/ui/Button/Button';
import { UiIcon } from '@/components/ui/UiIcon/UiIcon';
import { CountBadge } from '@/components/ui/CountBadge/CountBadge';
import { ResponderModePill } from '@/components/messages/ResponderModePill';
import { useUnreadCount } from '@/hooks/useMessages';
import { TOGGLE_MENU_EVENT } from '@/lib/navigation/tabs';
import styles from './Header.module.scss';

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

  // Phone tab bar „System“ opens/closes this menu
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
        <UiIcon name="menu" size={20} strokeLinejoin={null} />
      </Button>

      {/* Content scrolling up under the floating pill is blurred at the top edge (the pill itself stays sharp).
          Rendered after mount: a portal cannot be part of the server HTML. */}
      {mounted && createPortal(<div className={styles.topBlur} aria-hidden="true" />, document.body)}

      {/* Phones with the tab bar: dimmed, blurred page behind the open „System“ menu (a tap on it closes the menu).
          Portaled to body: inside the header it would also cover the pill's own background and logo. */}
      {mobileOpen && createPortal(<div className={styles.menuBackdrop} aria-hidden="true" />, document.body)}

      {/* Header actions */}
      <div
        ref={actionsRef}
        className={`${styles.headerActions} ${mobileOpen ? styles.headerActionsOpen : ''}`}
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

        {/* Theme toggle (on phones with the tab bar the profile menu has the theme row) */}
        <ThemeSwitcher className={`${styles.headerDropdownBtn} ${styles.headerTheme}`} iconClassName={styles.headerDropdownBtnIcon} />

        {/* Profile dropdown */}
        <ProfileMenu onReload={handleReload} />
      </div>

      {/* Create Ad Modal */}
      <CreateAdModal open={createModalOpen} onClose={() => setCreateModalOpen(false)} />
    </header>
  );
}

/** True on the section's page and its sub-pages (/ads, /ads/edit/…). */
function isSection(pathname: string | null, href: string): boolean {
  return !!pathname && (pathname === href || pathname.startsWith(`${href}/`));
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
