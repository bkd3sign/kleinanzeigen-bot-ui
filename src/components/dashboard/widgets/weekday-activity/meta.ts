import { anotherLook, firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

const WEEKDAY_ACTIVITY = firstLook({
  id: 'weekday-activity',
  look: 'cells',
  lookLabel: 'Felder',
  title: 'Aktivität je Wochentag',
  category: 'time',
  description: 'Aufrufe im Schnitt je Wochentag.',
  helps: 'Den besten Wochentag für neue Anzeigen finden.',
  sizes: ['s', 'm', 'l'],
  defaultSize: 's',
  sizeNotes: {
    s: 'Sieben Felder, gefärbt nach Aufrufen, und der beste Tag.',
    m: 'Die sieben Felder mit dem Aufrufe-Durchschnitt je Tag als Zahl darunter.',
    l: 'Die Felder in drei Reihen für Aufrufe, Merkliste und Anfragen, dazu ein Satz zum stärksten und schwächsten Tag.',
  },
  data: ['ad-stats/totals'],
});

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  WEEKDAY_ACTIVITY,
  anotherLook(WEEKDAY_ACTIVITY, {
    look: 'columns',
    lookLabel: 'Säulen',
    sizeNotes: {
      s: 'Sieben Säulen der Aufrufe; der Wert beim Antippen, dazu der beste Tag.',
      m: 'Die sieben Säulen mit dem Aufrufe-Durchschnitt als Zahl, der beste Tag markiert.',
      l: 'Je Wochentag Aufrufe, Merkliste und Anfragen als Säulen, dazu ein Satz zum stärksten und schwächsten Tag.',
    },
  }),
];
