import { anotherLook, firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

const QUOTA = firstLook({
  id: 'quota',
  look: 'rows',
  lookLabel: 'Zeilen',
  title: 'Kontingent',
  category: 'overview',
  description: 'Wie viele kostenlose Anzeigen du noch einstellen kannst.',
  helps: 'Vermeiden, dass eine Anzeige an der Bestellseite hängen bleibt.',
  sizes: ['s', 'm'],
  defaultSize: 's',
  sizeNotes: {
    s: 'Die freien Anzeigen groß, darunter ein Balken mit den Anteilen der Bereiche; der Hinweis im ⓘ.',
    m: 'Dazu die übrigen Kontingente als schmale Balken.',
  },
  data: ['quota/current'],
});

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  QUOTA,
  anotherLook(QUOTA, {
    look: 'gauge',
    lookLabel: 'Tacho',
    sizeNotes: {
      s: 'Ein Halbkreis zeigt, wie weit das Kontingent ausgeschöpft ist; in der Mitte die freien Anzeigen.',
      m: 'Der Halbkreis mit Legende der Bereiche, die übrigen Kontingente und der Hinweis.',
    },
  }),
];
