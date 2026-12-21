import { anotherLook, firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

const REPUTATION = firstLook({
  id: 'reputation',
  look: 'chart',
  lookLabel: 'Verlauf',
  title: 'Ruf über die Zeit',
  category: 'account',
  description: 'Bewertungen und Follower deines Kontos, ein Wert pro Tag.',
  helps: 'Sehen, wie dein Ruf bei Kleinanzeigen über Wochen und Monate wächst.',
  sizes: ['s', 'm', 'l'],
  defaultSize: 'm',
  sizeNotes: {
    s: 'Legende mit den heutigen Zahlen, darunter der Verlauf; Zeitraum wählbar.',
    m: 'Verlauf von Bewertungen und Follower mit den heutigen Zahlen darunter; Zeitraum wählbar.',
    l: 'Bewertungen, Schnitt (mit Verlauf) und Follower mit Veränderung, darunter der Verlauf mit den heutigen Zahlen.',
  },
  data: ['reputation/series', 'live:ka-profile'],
});

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  REPUTATION,
  anotherLook(REPUTATION, {
    look: 'figures',
    lookLabel: 'Zahlen',
    sizeNotes: {
      s: 'Bewertungen, Schnitt und Follower untereinander, je mit Veränderung und Verlauf im Hintergrund.',
      m: 'Die drei Zahlen nebeneinander mit Veränderung und dem Wert vom Beginn des Zeitraums.',
      l: 'Die drei Zahlen nebeneinander mit Veränderung und dem Wert vom Beginn des Zeitraums.',
    },
  }),
  anotherLook(REPUTATION, {
    look: 'bars',
    lookLabel: 'Säulen',
    description: 'Neue Bewertungen und Follower pro Woche, im Jahr pro Monat.',
    helps: 'Sehen, in welchen Wochen dein Konto Bewertungen und Follower dazugewonnen hat.',
    sizeNotes: {
      s: 'Legende mit der Summe, darunter die Säulen; Zeitraum wählbar.',
      m: 'Säulen pro Woche oder Monat; Zeitraum wählbar.',
      l: 'Breite Säulen pro Woche oder Monat mit Legende.',
    },
  }),
];
