import { anotherLook, firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

const PRICE_VIEWS = firstLook({
  id: 'price-views',
  title: 'Preis gegen Aufrufe',
  category: 'price',
  description: 'Jede Anzeige als Punkt: Preis gegen Aufrufe pro Tag. Rot markiert sind teure Anzeigen, die kaum aufgerufen werden.',
  helps: 'Erkennen, welche Anzeigen vermutlich zu teuer sind und eine Preissenkung brauchen.',
  sizes: ['s', 'm', 'l'],
  defaultSize: 'm',
  sizeNotes: {
    s: 'Die Zahl der roten Anzeigen mit kleinem Diagramm.',
    m: 'Das Diagramm mit kurzer Legende.',
    l: 'Breites Diagramm, daneben die roten Anzeigen mit Preis und Aufrufen pro Tag.',
  },
  data: ['ads', 'ad-stats/current'],
});

/** The looks of this family in board order; a family of one since age against interest became its own family. */
export const looks: readonly WidgetMeta[] = [PRICE_VIEWS];
