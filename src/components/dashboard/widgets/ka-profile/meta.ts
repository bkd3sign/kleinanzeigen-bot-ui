import { firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

/** The looks of this family in board order; a family of one. */
export const looks: readonly WidgetMeta[] = [
  firstLook({
    id: 'ka-profile',
    title: 'Dein Konto bei Kleinanzeigen',
    category: 'account',
    description: 'So sieht Kleinanzeigen dich als Verkäufer.',
    helps: 'Anzeigen, Antwortzeit, Bewertung und Follower deines Kontos auf einen Blick.',
    sizes: ['s', 'm', 'l'],
    defaultSize: 'm',
    sizeNotes: {
      s: 'Bewertung, vier Kacheln (in der schmalen Zelle 2 × 2) und die Abzeichen.',
      m: 'Bewertung, vier Kacheln und die Abzeichen untereinander.',
      l: 'Bewertung, vier Kacheln und die Abzeichen untereinander.',
    },
    data: ['live:ka-profile'],
  }),
];
