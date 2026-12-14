import { anotherLook, firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

const CONVERSION = firstLook({
  id: 'conversion',
  look: 'bars',
  lookLabel: 'Balken',
  title: 'Conversion',
  category: 'performance',
  description: 'Von der Ansicht zur Anfrage: Aufrufe, Merkliste und Anfragen aller Anzeigen.',
  helps: 'Erkennen, ob Interessenten nach dem Ansehen auch schreiben.',
  sizes: ['s', 'm', 'l'],
  defaultSize: 'm',
  sizeNotes: {
    s: 'Die drei Balken mit Anzahl; die Quote beim Antippen.',
    m: 'Fünf Balken: die drei Schritte mit der Quote in %, darunter Ø Aufrufe/Tag und die Anzeigen mit Anfrage.',
    l: 'Fünf Balken wie in M, dazu die Conversion der 5 meistgesehenen Kategorien.',
  },
  needs: ['ads', 'stats'],
});

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  CONVERSION,
  anotherLook(CONVERSION, {
    look: 'figures',
    lookLabel: 'Zahlen',
    sizeNotes: {
      s: 'Aufrufe, Merkliste und Anfragen als drei Zahlen mit Pfeilen; die Quote beim Antippen.',
      m: 'Die drei Zahlen größer mit der Quote unter jedem Pfeil, darunter zwei Balken mit Ø Aufrufe/Tag und den Anzeigen mit Anfrage.',
      l: 'Die drei Zahlen mit Quote, darunter zwei Balken, dazu die Conversion der 5 meistgesehenen Kategorien.',
    },
  }),
];
