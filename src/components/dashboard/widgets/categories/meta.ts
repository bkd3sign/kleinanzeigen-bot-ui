import { firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  firstLook({
    id: 'categories',
    title: 'Kategorien',
    category: 'overview',
    description: 'Anzahl der Anzeigen je Kategorie.',
    helps: 'Sehen, worauf sich dein Angebot verteilt.',
    sizes: ['s', 'm', 'l'],
    defaultSize: 's',
    sizeNotes: {
      s: 'Die 3 größten Kategorien nach Anzahl.',
      m: 'Die 5 größten Kategorien mit Anteil in %.',
      l: 'Bis zu 12 Zeilen in zwei Spalten mit Anzahl, Anteil und Wert; weitere Kategorien als Summe „Weitere“.',
    },
    data: ['ads', 'ad-stats/current'],
  }),
];
