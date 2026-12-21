import { anotherLook, firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

const STATS_TABLE = firstLook({
  id: 'stats-table',
  look: 'table',
  lookLabel: 'Tabelle',
  title: 'Anzeigen auf Kleinanzeigen',
  category: 'performance',
  description: 'Status, Aufrufe und Laufzeit je Anzeige; ein Klick auf eine Zeile zeigt die letzten 14 Tage.',
  helps: 'Einzelne Anzeigen vergleichen und schwache finden.',
  sizes: ['s', 'm', 'l'],
  defaultSize: 'l',
  sizeNotes: {
    s: 'Die mittlere Tabelle (Titel, Status, Nachrichten, Aufrufe, Merkliste) passt in die kleine Zelle.',
    m: 'Tabelle mit Titel, Status, Nachrichten, Aufrufen und Merkliste.',
    l: 'Die ganze Tabelle mit allen Spalten.',
  },
  data: ['ads', 'ad-stats/current', 'ad-stats/chains', 'price-suggestions/latest', 'live:ad-history'],
});

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  STATS_TABLE,
  anotherLook(STATS_TABLE, {
    look: 'list',
    lookLabel: 'Liste',
    sizes: ['s', 'm', 'l'],
    defaultSize: 'l',
    sizeNotes: {
      s: 'Kompakte Liste mit Status, Titel und Aufrufen.',
      m: 'Die Liste, je Zeile auch Merkliste und Nachrichten.',
      l: 'Die Liste in zwei Spalten.',
    },
  }),
];
