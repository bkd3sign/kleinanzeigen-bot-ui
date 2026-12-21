/** Phone tab bar (iOS style): four top-level destinations. Everything else stays in the header menu. */
export type TabId = 'ads' | 'dashboard' | 'messages' | 'system';

export const MOBILE_TABS: ReadonlyArray<{ id: TabId; label: string; href: string }> = [
  { id: 'ads', label: 'Anzeigen', href: '/ads' },
  { id: 'dashboard', label: 'Dashboard', href: '/dashboard' },
  { id: 'messages', label: 'Nachrichten', href: '/messages' },
  { id: 'system', label: 'System', href: '/settings' },
];

/** The „System“ tab does not navigate: it opens the header menu (window event, Header listens). */
export const TOGGLE_MENU_EVENT = 'app:toggle-menu';

/** An open drawer closes itself from outside the menu (swipe): the profile menu inside listens and folds. */
export const CLOSE_MENU_EVENT = 'app:close-menu';

/** True on the section's page and its sub-pages (/ads, /ads/edit/…). */
export function isSection(pathname: string | null, href: string): boolean {
  return !!pathname && (pathname === href || pathname.startsWith(`${href}/`));
}

export function tabForPath(pathname: string): TabId | null {
  return MOBILE_TABS.find((tab) => isSection(pathname, tab.href))?.id ?? null;
}
