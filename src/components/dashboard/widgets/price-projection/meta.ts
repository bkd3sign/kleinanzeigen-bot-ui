import { anotherLook, firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

const PRICE_PROJECTION = firstLook({
  id: 'price-projection',
  look: 'chart',
  lookLabel: 'Diagramm',
  title: 'Preisprojektion',
  category: 'price',
  description: 'Summe der Preise aller Anzeigen mit Auto-Senkung für die nächsten Tage.',
  helps: 'Abschätzen, wie weit deine Preise durch die automatische Senkung fallen.',
  sizes: ['s', 'm', 'l'],
  defaultSize: 'm',
  sizeNotes: {
    s: 'Das Diagramm, niedriger, für 28 Tage; Heute → in 28 Tagen darunter.',
    m: 'Diagramm mit Wahl des Zeitraums.',
    l: 'Breites Diagramm, daneben die nächsten Preissenkungen.',
  },
  data: ['ads', 'ad-stats/current'],
});

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  PRICE_PROJECTION,
  anotherLook(PRICE_PROJECTION, {
    look: 'figures',
    lookLabel: 'Zahlen',
    sizeNotes: {
      s: 'Heute und in 28 Tagen als Zahlen mit Differenz und kleinem Verlauf.',
      m: 'Die Zahlen mit kleinem Verlauf und Wahl des Zeitraums.',
      l: 'Die Zahlen mit Verlauf und Zeitraum, daneben die nächsten Preissenkungen.',
    },
  }),
];
