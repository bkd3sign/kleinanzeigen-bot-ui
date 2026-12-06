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

function matches(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function tabForPath(pathname: string): TabId | null {
  return MOBILE_TABS.find((tab) => matches(pathname, tab.href))?.id ?? null;
}
