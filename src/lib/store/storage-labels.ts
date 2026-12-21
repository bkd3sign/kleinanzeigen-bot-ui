// Categories of the storage overview; pure, shared by the size walk and the settings page.

export const CATEGORIES = ['ads', 'downloaded', 'archive', 'drafts', 'history', 'thumbs', 'browser', 'diagnostics', 'logs', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  ads: 'Anzeigen (Dateien und Bilder)',
  downloaded: 'Heruntergeladene Anzeigen',
  archive: 'Archiv',
  drafts: 'Entwürfe',
  history: 'Verlauf',
  thumbs: 'Vorschaubilder',
  browser: 'Browser-Profile',
  diagnostics: 'Diagnose',
  logs: 'Protokolle',
  other: 'Sonstiges',
};

export type CategoryGroup = 'cleaned' | 'kept' | 'server';

/** Groups of the overview in display order, with their headings. */
export const CATEGORY_GROUPS: readonly { id: CategoryGroup; label: string }[] = [
  { id: 'cleaned', label: 'Wird bereinigt' },
  { id: 'kept', label: 'Bleibt erhalten' },
  { id: 'server', label: 'Nur auf dem Server löschbar' },
];

interface CategoryInfo {
  group: CategoryGroup;
  /** One short phrase for what the app does with the category on its own (checked against the daily cleanup, the retention rules and „Verlauf löschen“); null where only the server-only note applies. */
  status: string | null;
  /** No automatic rule and no delete button: the admin removes the folders on the server. */
  serverOnly?: true;
}

/** The one source for the grouping and the status line of every category row. */
export const CATEGORY_INFO: Record<Category, CategoryInfo> = {
  history: { group: 'cleaned', status: 'wird nach der Aufbewahrung bereinigt · „Verlauf löschen“ entfernt ihn' },
  thumbs: { group: 'cleaned', status: 'ungenutzte nach 30 Tagen, entstehen neu' },
  ads: { group: 'kept', status: 'wird nie entfernt' },
  // Server drafts (.offline-drafts) with an unfinished photo upload go after 7 days; drafts downloaded from Kleinanzeigen stay
  drafts: { group: 'kept', status: 'unfertige Server-Entwürfe nach 7 Tagen' },
  downloaded: { group: 'kept', status: 'wird nie entfernt' },
  archive: { group: 'kept', status: 'wird nie entfernt' },
  browser: { group: 'server', status: null, serverOnly: true },
  diagnostics: { group: 'server', status: null, serverOnly: true },
  logs: { group: 'server', status: null, serverOnly: true },
  other: { group: 'server', status: null, serverOnly: true },
};

/** The categories of each group in display order, biggest first (ties keep the order of CATEGORIES). */
export function groupedCategories(bytesOf: (category: Category) => number): { id: CategoryGroup; label: string; categories: Category[] }[] {
  return CATEGORY_GROUPS.map((group) => ({
    ...group,
    categories: CATEGORIES.filter((c) => CATEGORY_INFO[c].group === group.id).sort((a, b) => bytesOf(b) - bytesOf(a)),
  }));
}

/** The confirmation of „Verlauf löschen“: what goes and what stays (the datasets flagged `history` in the registry), for every target alike. */
export const CLEAR_HISTORY_BULLETS: readonly string[] = [
  'Gelöscht: alle Verlaufsdaten (Statistik, Ruf, Kontingent, Preisvorschläge, Nachrichten, Bot-Läufe). Zahlen fehlen bis zum nächsten Abgleich.',
  'Bleibt: Anzeigen, Bilder, Entwürfe, Einstellungen.',
];

/** Said once under the user list of the admin: deleting a user is not „Verlauf löschen“. */
export const DELETE_USER_NOTE = 'Beim Löschen eines Nutzers wird sein ganzer Arbeitsbereich entfernt, auch Anzeigen und Bilder. Der Owner lässt sich nicht löschen.';

/** The parts after the file counts of a category row: its status, then for server-only folders where they are and who can delete them. */
export function categoryNoteParts(category: Category, folders: readonly string[]): string[] {
  const { status, serverOnly } = CATEGORY_INFO[category];
  const parts: string[] = status ? [status] : [];
  if (serverOnly) {
    if (folders.length > 0) parts.push(`Ordner: ${folders.join(', ')}`);
    parts.push('nur auf dem Server löschbar');
  }
  return parts;
}
