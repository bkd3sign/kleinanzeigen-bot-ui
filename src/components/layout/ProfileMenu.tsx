'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { useTransitionRouter } from '@/hooks/useTransitionRouter';
import { confirmLeave, rearmLeaveGuard } from '@/lib/navigation/leave-guard';
import { AppLink } from '@/components/shared/AppLink';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/lib/api/client';
import { Avatar, Button, Segmented, SegmentButton, useToast } from '@/components/ui';
import { useAboutModal } from '@/contexts/AboutModalContext';
import type { Job } from '@/types/bot';
import { CLOSE_MENU_EVENT, TOGGLE_MENU_EVENT, isSection } from '@/lib/navigation/tabs';
import { UiIcon, type UiIconName } from '@/components/ui';
import { THEME_ICON } from './ThemeSwitcher';
import { useThemeToggle } from '@/hooks/useThemeToggle';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import type { Theme } from '@/hooks/useTheme';
import styles from './ProfileMenu.module.scss';

interface ProfileMenuProps {
  /** Installed app: reloads the page data and closes the menu; a row of the operations group on phones with the tab bar. */
  onReload?: () => void;
  /** Runs whenever the menu closes itself, so the header menu around it closes with it. */
  onClose?: () => void;
  /** Phone drawer layout (phone width with the tab bar); decided by the header, which also owns the drawer shell. */
  drawer?: boolean;
  /** The header menu around it is open: in the drawer layout the menu is then shown regardless of its own state. */
  drawerOpen?: boolean;
  /** The header owns these dialogs, so they survive the menu being re-mounted (breakpoint change). */
  onDownload?: () => void;
  onBotCommands?: () => void;
  /** Name from the ad defaults, loaded once by the header. */
  contactName?: string | null;
}

/** The theme choices of the drawer's three-way control. */
const THEME_CHOICES: ReadonlyArray<{ value: Theme; label: string }> = [
  { value: 'light', label: 'Hell' },
  { value: 'dark', label: 'Dunkel' },
  { value: 'system', label: 'Auto' },
];

export function ProfileMenu({ onReload, onClose, drawer = false, drawerOpen, onDownload, onBotCommands, contactName }: ProfileMenuProps = {}) {
  const { user, logout } = useAuth();
  // Logout leaves the logged-in views: no page transition, only the leave guard.
  const router = useGuardedRouter();
  const transitionRouter = useTransitionRouter();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const loggingOutRef = useRef(false);

  const isAdmin = user?.role === 'admin';
  const { theme, set: setTheme } = useThemeToggle();
  const { toast } = useToast();
  const { openAbout } = useAboutModal();

  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // The drawer shell (header menu open) never shows without its content
  const shown = isOpen || (drawer && !!drawerOpen);
  // The open drawer is modal: focus stays inside and the page behind does not scroll
  useFocusTrap(menuRef, shown && drawer);
  useBodyScrollLock(shown && drawer);

  const close = useCallback(() => {
    setIsOpen(false);
    onClose?.();
  }, [onClose]);

  // The tab bar's system tab opens the header menu with this menu already unfolded; a swipe on the drawer folds it
  useEffect(() => {
    const open = () => setIsOpen(true);
    const fold = () => setIsOpen(false);
    window.addEventListener(TOGGLE_MENU_EVENT, open);
    window.addEventListener(CLOSE_MENU_EVENT, fold);
    return () => {
      window.removeEventListener(TOGGLE_MENU_EVENT, open);
      window.removeEventListener(CLOSE_MENU_EVENT, fold);
    };
  }, []);

  // The drawer takes the focus when it opens and hands it back to the tab bar's system tab when it closes
  useEffect(() => {
    if (!shown || !drawer) return;
    closeButtonRef.current?.focus();
    return () => document.querySelector<HTMLElement>('[data-menu-toggle]')?.focus();
  }, [shown, drawer]);

  // A page change closes it (like the header menu), so it never reopens already unfolded from a stale state
  const pathname = usePathname();
  useEffect(() => {
    setIsOpen(false);
  }, [pathname]);

  const handleVerify = useCallback(async () => {
    close();
    try {
      await api.post<Job>('/api/bot/verify', { verbose: true });
      toast('success', 'Anzeigen werden geprüft…');
    } catch {
      toast('error', 'Fehler beim Starten');
    }
  }, [toast, close]);

  const handleDownload = useCallback(() => {
    close();
    onDownload?.();
  }, [close, onDownload]);

  const displayName = contactName || user?.display_name || user?.email || '';

  const handleLogout = useCallback(async () => {
    // A second tap while a run is under way (dialogs, upload wait) must not start another one.
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    // The menu stays open showing the busy label for the whole run: dialogs, the draft upload (up to 2 min) and the cleanup.
    setLoggingOut(true);
    try {
      // Unsaved input on the open page: ask first; the router below then passes the answer on.
      if (!(await confirmLeave())) return;
      // Further guards (pending offline drafts) live in logout(); false = the user stayed.
      if (await logout()) router.replace('/login');
      // The user stayed with the page after discarding: the input is still on screen and must stay guarded.
      else rearmLeaveGuard();
    } finally {
      loggingOutRef.current = false;
      setLoggingOut(false);
      close();
    }
  }, [logout, router, close]);

  // Close on outside click
  useEffect(() => {
    if (!shown) return;
    const handleClick = (e: MouseEvent) => {
      // The dialogs of a logout run live outside the menu: answering them must not close it.
      if (loggingOutRef.current) return;
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, [shown]);

  // Close on Escape
  useEffect(() => {
    if (!shown) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loggingOutRef.current) close();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [shown, close]);

  /** The drawer marks the row of the page the user is on. */
  const current = (href: string) => drawer && isSection(pathname, href);
  const initials = displayName
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

  return (<>
    <div className={styles.dropdown} ref={dropdownRef}>
      <Button
        variant="bare"
        className={`${styles.trigger} ${isOpen ? styles.triggerOpen : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          setIsOpen((prev) => !prev);
        }}
        title="Profil"
        aria-expanded={isOpen}
      >
        <Avatar initials={initials} />
        {displayName && (
          <span className={styles.profileName}>{displayName}</span>
        )}
        <span className={styles.chevron}>
          <UiIcon name="caretDownPoly" bare />
        </span>
      </Button>

      {shown && (
        <div
          ref={menuRef}
          className={`${styles.menu} ${drawer ? styles.menuDrawer : ''}`}
          {...(drawer ? { role: 'dialog', 'aria-modal': true, 'aria-label': 'System' } : {})}
        >
          <div className={`${styles.menuHeader} ${drawer ? styles.menuHeaderDrawer : ''}`}>
            {drawer && <Avatar initials={initials} size="lg" />}
            <div className={styles.menuHeaderText}>
              <div className={styles.menuHeaderTitle}>{displayName || 'Profil'}</div>
              {/* Signed-in account, so it is clear which login is active */}
              <div className={styles.menuHeaderSub} title={user?.email}>
                {user?.email ? `${user.email} · ` : ''}{isAdmin ? 'Admin' : 'Benutzer'}
              </div>
            </div>
            {drawer && (
              <Button ref={closeButtonRef} variant="outline" size="icon" className={styles.menuClose} aria-label="Menü schließen" onClick={close}>
                <UiIcon name="close" size="sm" />
              </Button>
            )}
          </div>

          <div className={drawer ? styles.menuBodyDrawer : undefined}>
          <div className={styles.sectionLabel}>Betrieb</div>
          <MenuRow tag="Audit" onClick={handleVerify} icon="checkCircle">
            Anzeigen prüfen
          </MenuRow>
          <MenuRow tag="Sync" onClick={handleDownload} icon="download">
            Live Backup
          </MenuRow>
          {isAdmin && (
            <MenuRow tag="CLI" onClick={() => { close(); onBotCommands?.(); }} icon="terminal">
              Bot-Befehle
            </MenuRow>
          )}
          {onReload && (
            <MenuRow tag="App" className={styles.menuItemPhoneApp} onClick={() => { close(); onReload(); }} icon="rotateCw">
              Neu laden
            </MenuRow>
          )}

          <div className={styles.separator} />
          <div className={styles.sectionLabel}>Konto</div>
          <MenuRow tag="Account" href="/account" onClick={close} icon="user" current={current('/account')}>
            Profil
          </MenuRow>
          <MenuRow tag="Regeln" href="/automation" onClick={close} icon="clock" current={current('/automation')}>
            Automatisierung
          </MenuRow>
          {isAdmin && (
            <>
              <MenuRow tag="Admin" onClick={() => { close(); transitionRouter.push('/admin'); }} icon="users" current={current('/admin')}>
                Verwaltung
              </MenuRow>
              <MenuRow tag="System" href="/logs" onClick={close} icon="fileLog" current={current('/logs')}>
                Logs
              </MenuRow>
              <MenuRow tag="Global" href="/settings" onClick={close} icon="settings" current={current('/settings')}>
                Einstellungen
              </MenuRow>
            </>
          )}

          {(isAdmin || !drawer) && <div className={styles.separator} />}
          {isAdmin && (
            <MenuRow tag="Info" onClick={() => { close(); openAbout(); }} icon="info">
              Über
            </MenuRow>
          )}
          {!drawer && (
            <MenuRow tag="Exit" onClick={handleLogout} disabled={loggingOut} icon="logout">
              {loggingOut ? 'Wird abgemeldet …' : 'Abmelden'}
            </MenuRow>
          )}
          </div>

          {drawer && (
            <div className={styles.menuFooter}>
              <Segmented label="Darstellung" fill>
                {THEME_CHOICES.map(({ value, label }) => (
                  <SegmentButton key={value} active={theme === value} onClick={(e) => setTheme(value, e.currentTarget)}>
                    <UiIcon name={THEME_ICON[value]} size="sm" />
                    {label}
                  </SegmentButton>
                ))}
              </Segmented>
              <Button variant="danger" className={styles.logoutButton} onClick={handleLogout} disabled={loggingOut}>
                <UiIcon name="logout" size="md" />
                {loggingOut ? 'Wird abgemeldet …' : 'Abmelden'}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
    </>
  );
}

interface MenuRowProps {
  icon: UiIconName;
  tag: string;
  children: React.ReactNode;
  onClick?: (e: React.MouseEvent<HTMLElement>) => void;
  /** Link rows navigate through AppLink (leave guard + page transition); others are buttons. */
  href?: string;
  disabled?: boolean;
  className?: string;
  /** The row of the page the user is on (drawer only): accent tint and aria-current. */
  current?: boolean;
}

/** One row of the profile menu: icon + label left, muted tag right. */
function MenuRow({ icon, tag, children, onClick, href, disabled, className, current }: MenuRowProps) {
  const content = (
    <>
      <span className={styles.menuItemLeft}>
        <span className={styles.menuItemIcon}>
          <UiIcon name={icon} bare />
        </span>
        <span className={styles.menuItemLabel}>{children}</span>
      </span>
      <span className={styles.menuItemTag} data-tag={tag} aria-hidden="true" />
    </>
  );
  const rowClass = className ? `${styles.menuItem} ${className}` : styles.menuItem;
  const ariaCurrent = current ? ('page' as const) : undefined;
  return href ? (
    <AppLink href={href} className={rowClass} onClick={onClick} aria-current={ariaCurrent}>{content}</AppLink>
  ) : (
    <Button variant="bare" className={rowClass} onClick={onClick} disabled={disabled} aria-current={ariaCurrent}>{content}</Button>
  );
}
