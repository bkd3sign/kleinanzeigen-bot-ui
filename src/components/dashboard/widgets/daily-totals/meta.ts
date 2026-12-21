import { anotherLook, firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

const DAILY_TOTALS = firstLook({
  id: 'daily-totals',
  title: 'Aufrufe, Merkliste, Nachrichten',
  category: 'performance',
  description: 'Alle Anzeigen, pro Tag, letzte 30 Tage.',
  helps: 'Trends über Wochen sehen: Wachsen die Aufrufe, interessiert sich jemand für die Anzeigen?',
  sizes: ['s', 'm', 'l'],
  defaultSize: 'm',
  sizeNotes: {
    s: 'Die Summen der letzten 30 Tage als drei Kacheln.',
    m: 'Das Diagramm mit Legende aus Summen.',
    l: 'Breites Diagramm, darunter Datum und Summen.',
  },
  data: ['ad-stats/daily'],
});

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  DAILY_TOTALS,
  anotherLook(DAILY_TOTALS, {
    look: 'bars',
    lookLabel: 'Balken',
    sizeNotes: {
      s: 'Die Summen der letzten 30 Tage als drei Kacheln.',
      m: 'Balken je Tag, gestapelt über Aufrufe, Merkliste und Nachrichten.',
      l: 'Breite gestapelte Balken je Tag, darunter Datum und Summen.',
    },
  }),
];
