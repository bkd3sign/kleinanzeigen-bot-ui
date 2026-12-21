import { describe, it, expect } from 'vitest';
import { CATEGORIES, CATEGORY_GROUPS, CATEGORY_INFO, CLEAR_HISTORY_BULLETS, DELETE_USER_NOTE, categoryNoteParts, groupedCategories } from '../storage-labels';

describe('category status', () => {
  it('every category has an info entry', () => {
    expect(Object.keys(CATEGORY_INFO).sort()).toEqual([...CATEGORIES].sort());
  });

  it('„Verlauf löschen“ is named on the history row only', () => {
    for (const category of CATEGORIES) {
      expect(CATEGORY_INFO[category].status?.includes('Verlauf löschen') ?? false, category).toBe(category === 'history');
    }
  });

  it('ads, downloads and archive are never removed and carry no server-only note', () => {
    expect(categoryNoteParts('ads', ['ads'])).toEqual(['wird nie entfernt']);
    expect(categoryNoteParts('downloaded', ['downloaded-ads'])).toEqual(['wird nie entfernt']);
    expect(categoryNoteParts('archive', ['archive'])).toEqual(['wird nie entfernt']);
  });

  it('history, thumbnails and drafts say what the cleanup really does', () => {
    expect(categoryNoteParts('history', ['.data'])).toEqual(['wird nach der Aufbewahrung bereinigt · „Verlauf löschen“ entfernt ihn']);
    expect(categoryNoteParts('thumbs', [])).toEqual(['ungenutzte nach 30 Tagen, entstehen neu']);
    expect(categoryNoteParts('drafts', [])).toEqual(['unfertige Server-Entwürfe nach 7 Tagen']);
  });

  it('browser, diagnostics, logs and other only name their folders as server-only', () => {
    for (const category of ['browser', 'diagnostics', 'logs', 'other'] as const) {
      expect(categoryNoteParts(category, ['x'])).toEqual(['Ordner: x', 'nur auf dem Server löschbar']);
    }
  });
});

describe('grouping of the overview', () => {
  const bytes: Record<string, number> = { history: 5, thumbs: 90, ads: 10, drafts: 30, downloaded: 20, archive: 20, browser: 7, diagnostics: 700, logs: 1, other: 7 };
  const groups = groupedCategories((c) => bytes[c]);

  it('keeps the fixed group order and headings', () => {
    expect(CATEGORY_GROUPS.map((g) => g.label)).toEqual(['Wird bereinigt', 'Bleibt erhalten', 'Nur auf dem Server löschbar']);
    expect(groups.map((g) => g.id)).toEqual(['cleaned', 'kept', 'server']);
  });

  it('puts every category in exactly the group of its info and sorts each group by size, ties in category order', () => {
    expect(groups.map((g) => g.categories)).toEqual([
      ['thumbs', 'history'],
      ['drafts', 'downloaded', 'archive', 'ads'],
      ['diagnostics', 'browser', 'other', 'logs'],
    ]);
    expect(groups.flatMap((g) => g.categories).sort()).toEqual([...CATEGORIES].sort());
  });
});

describe('texts around deleting history and users', () => {
  it('the confirmation names what is deleted and what stays, in two short lines', () => {
    expect(CLEAR_HISTORY_BULLETS).toEqual([
      'Gelöscht: alle Verlaufsdaten (Statistik, Ruf, Kontingent, Preisvorschläge, Nachrichten, Bot-Läufe). Zahlen fehlen bis zum nächsten Abgleich.',
      'Bleibt: Anzeigen, Bilder, Entwürfe, Einstellungen.',
    ]);
  });

  it('says that deleting a user removes the whole workspace, and that the owner cannot be deleted', () => {
    expect(DELETE_USER_NOTE).toBe('Beim Löschen eines Nutzers wird sein ganzer Arbeitsbereich entfernt, auch Anzeigen und Bilder. Der Owner lässt sich nicht löschen.');
  });
});
