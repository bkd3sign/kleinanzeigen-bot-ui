import { firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

const CONVERSION = firstLook({
  id: 'conversion',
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
  data: ['ads', 'ad-stats/current'],
});

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [CONVERSION];
