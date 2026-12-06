'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useGuardedRouter } from '@/hooks/useGuardedRouter';
import { useTransitionRouter } from '@/hooks/useTransitionRouter';
import { confirmLeave, rearmLeaveGuard } from '@/lib/navigation/leave-guard';
import { AppLink } from '@/components/shared/AppLink';
import { useAuth } from '@/hooks/useAuth';
import { api } from '@/lib/api/client';
import { Button, useToast } from '@/components/ui';
import { DownloadModal } from '@/components/bot/DownloadModal';
import { BotCommandsModal } from '@/components/bot/BotCommandsModal';
import { useAboutModal } from '@/contexts/AboutModalContext';
import type { Job } from '@/types/bot';
import { TOGGLE_MENU_EVENT } from '@/lib/navigation/tabs';
import { UiIcon, type UiIconName } from '@/components/ui';
import { THEME_ICON, THEME_LABEL } from './ThemeSwitcher';
import { useThemeToggle } from '@/hooks/useThemeToggle';
import styles from './ProfileMenu.module.scss';

interface ProfileMenuProps {
  /** Installed app: reloads the page data and closes the menu; a row of the operations group on phones with the tab bar. */
  onReload?: () => void;
}

export function ProfileMenu({ onReload }: ProfileMenuProps = {}) {
  const { user, logout } = useAuth();
  // Logout leaves the logged-in views: no page transition, only the leave guard.
  const router = useGuardedRouter();
  const transitionRouter = useTransitionRouter();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const loggingOutRef = useRef(false);

  const isAdmin = user?.role === 'admin';
  const { theme, toggle: toggleTheme } = useThemeToggle();
  const { toast } = useToast();
  const { openAbout } = useAboutModal();

  // Phone tab bar „System“ opens the header menu with this menu already unfolded
  useEffect(() => {
    const open = () => setIsOpen(true);
    window.addEventListener(TOGGLE_MENU_EVENT, open);
    return () => window.removeEventListener(TOGGLE_MENU_EVENT, open);
  }, []);

  // A page change closes it (like the header menu), so it never reopens already unfolded from a stale state
  const pathname = usePathname();
  useEffect(() => {
    setIsOpen(false);
  }, [pathname]);

  const handleVerify = useCallback(async () => {
    setIsOpen(false);
    try {
      await api.post<Job>('/api/bot/verify', { verbose: true });
      toast('success', 'Anzeigen werden geprüft…');
    } catch {
      toast('error', 'Fehler beim Starten');
    }
  }, [toast]);

  const [downloadOpen, setDownloadOpen] = useState(false);
  const [botCmdsOpen, setBotCmdsOpen] = useState(false);

  const handleDownload = useCallback(() => {
    setIsOpen(false);
    setDownloadOpen(true);
  }, []);
  const [contactName, setContactName] = useState<string | null>(null);

  useEffect(() => {
    api.get<{ ad_defaults?: { contact?: { name?: string } } }>('/api/system/config')
      .then((data) => {
        const name = data.ad_defaults?.contact?.name;
        if (name) setContactName(name);
      })
      .catch(() => {});
  }, []);

  const displayName = contactName || user?.display_name || user?.email || '';

  const handleLogout = useCallback(async () => {
    // A second tap while a run is under way (dialogs, upload wait) must not start another one.
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    // The menu stays open with „Wird abgemeldet …“ for the whole run: dialogs, the draft upload (up to 2 min) and the cleanup.
    setLoggingOut(true);
    try {
      // Unsaved input on the open page: ask first; the router below then passes the answer on.
      if (!(await confirmLeave())) return;
      // Further guards (pending offline drafts) live in logout(); false = the user stayed.
      if (await logout()) router.replace('/login');
      // The user stayed with the page after „Verwerfen“: the input is still on screen and must stay guarded.
      else rearmLeaveGuard();
    } finally {
      loggingOutRef.current = false;
      setLoggingOut(false);
      setIsOpen(false);
    }
  }, [logout, router]);

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return;
    const handleClick = (e: MouseEvent) => {
      // The dialogs of a logout run live outside the menu: answering them must not close it.
      if (loggingOutRef.current) return;
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('click', handleClick);
    return () => document.removeEventListener('click', handleClick);
  }, [isOpen]);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loggingOutRef.current) setIsOpen(false);
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [isOpen]);

  const close = () => setIsOpen(false);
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
        <span className={styles.avatar} aria-hidden="true">{initials || '?'}</span>
        {displayName && (
          <span className={styles.profileName}>{displayName}</span>
        )}
        <span className={styles.chevron}>
          <UiIcon name="caretDownPoly" bare />
        </span>
      </Button>

      {isOpen && (
        <div className={styles.menu}>
          <div className={styles.menuHeader}>
            <div className={styles.menuHeaderTitle}>{displayName || 'Profil'}</div>
            {/* Signed-in account, so it is clear which login is active */}
            <div className={styles.menuHeaderSub} title={user?.email}>
              {user?.email ? `${user.email} · ` : ''}{isAdmin ? 'Admin' : 'Benutzer'}
            </div>
          </div>

          <div className={styles.sectionLabel}>Betrieb</div>
          <MenuRow tag="Audit" onClick={handleVerify} icon="checkCircle">
            Anzeigen prüfen
          </MenuRow>
          <MenuRow tag="Sync" onClick={handleDownload} icon="download">
            Live Backup
          </MenuRow>
          {isAdmin && (
            <MenuRow tag="CLI" onClick={() => { close(); setBotCmdsOpen(true); }} icon="terminal">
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
          <MenuRow tag="Account" href="/account" onClick={close} icon="user">
            Profil
          </MenuRow>
          <MenuRow tag="Regeln" href="/automation" onClick={close} icon="clock">
            Automatisierung
          </MenuRow>
          {isAdmin && (
            <>
              <MenuRow tag="Admin" onClick={() => { close(); transitionRouter.push('/admin'); }} icon="users">
                Verwaltung
              </MenuRow>
              <MenuRow tag="System" href="/logs" onClick={close} icon="fileLog">
                Logs
              </MenuRow>
              <MenuRow tag="Global" href="/settings" onClick={close} icon="settings">
                Einstellungen
              </MenuRow>
            </>
          )}

          <div className={styles.separator} />
          <MenuRow tag="Theme" className={styles.menuItemPhoneOnly} onClick={(e) => { toggleTheme(e.currentTarget); close(); }} icon={THEME_ICON[theme]}>
            {THEME_LABEL[theme]}
          </MenuRow>
          {isAdmin && (
            <MenuRow tag="Info" onClick={() => { close(); openAbout(); }} icon="info">
              Über
            </MenuRow>
          )}
          <MenuRow tag="Exit" onClick={handleLogout} disabled={loggingOut} icon="logout">
            {loggingOut ? 'Wird abgemeldet …' : 'Abmelden'}
          </MenuRow>
        </div>
      )}
    </div>

    <DownloadModal open={downloadOpen} onClose={() => setDownloadOpen(false)} />
    <BotCommandsModal open={botCmdsOpen} onClose={() => setBotCmdsOpen(false)} />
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
}

/** One row of the profile menu: icon + label left, muted tag right. */
function MenuRow({ icon, tag, children, onClick, href, disabled, className }: MenuRowProps) {
  const content = (
    <>
      <span className={styles.menuItemLeft}>
        <span className={styles.menuItemIcon}>
          <UiIcon name={icon} bare />
        </span>
        {children}
      </span>
      <span className={styles.menuItemTag} data-tag={tag} aria-hidden="true" />
    </>
  );
  const rowClass = className ? `${styles.menuItem} ${className}` : styles.menuItem;
  return href ? (
    <AppLink href={href} className={rowClass} onClick={onClick}>{content}</AppLink>
  ) : (
    <Button variant="bare" className={rowClass} onClick={onClick} disabled={disabled}>{content}</Button>
  );
}
