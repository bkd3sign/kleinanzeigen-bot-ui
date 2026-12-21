import { anotherLook, firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

const CATEGORY_VALUE = firstLook({
  id: 'category-value',
  look: 'treemap',
  lookLabel: 'Kacheln',
  title: 'Kategorien nach Wert',
  category: 'overview',
  description: 'Wo dein Geld gebunden ist: Summe der aktuellen Preise je Kategorie.',
  helps: 'Sehen, in welchen Kategorien der meiste Wert steckt.',
  sizes: ['s', 'm', 'l'],
  defaultSize: 'm',
  sizeNotes: {
    s: 'Das Mosaik wie in M, schmaler: die größte Kategorie groß, daneben bis zu 3 weitere untereinander, dazu die Summe.',
    m: 'Kacheln je Kategorie, groß nach Wert.',
    l: 'Die Kacheln wie in M, bis zu 9 Kategorien, je mit Wert und Anteil in %.',
  },
  data: ['ads', 'ad-stats/current'],
});

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  CATEGORY_VALUE,
  anotherLook(CATEGORY_VALUE, {
    look: 'bars',
    lookLabel: 'Balken',
    sizeNotes: {
      s: 'Die 4 wertvollsten Kategorien als Balken, dazu „Weitere“ und die Summe.',
      m: 'Die 6 wertvollsten Kategorien als Balken mit Wert und Anteil.',
      l: 'Bis zu 12 Kategorien als Balken in zwei Spalten mit Wert und Anteil.',
    },
  }),
];
