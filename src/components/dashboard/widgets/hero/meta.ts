import { firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  firstLook({
    id: 'hero',
    title: 'Verkaufswert',
    category: 'overview',
    description: 'Summe der aktuellen Preise deiner Anzeigen, dazu Online, Merkliste, Nachrichten und aktive Preissenkungen.',
    helps: 'Auf einen Blick sehen, was deine Anzeigen zusammen wert sind und was gerade online ist.',
    sizes: ['s', 'm', 'l'],
    defaultSize: 'm',
    sizeNotes: {
      s: 'Der Wert groß mit Online und Nachrichten; die Erklärung beim Antippen.',
      m: 'Der Wert mit Text, darunter die vier Zahlen.',
      l: 'Wert, Text, Listenpreis und Ø Preis je Anzeige links, die vier Zahlen groß rechts in einer Reihe.',
    },
    data: ['ads', 'ad-stats/current', 'messages-counts/current'],
  }),
];
