import { firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

/** Its own family: age against interest answers a different question than price against views, so it is not a look of it. */
export const AGE_INTEREST = firstLook({
  id: 'age-interest',
  title: 'Alter gegen Interesse',
  category: 'performance',
  description: 'Jeder Punkt ist eine Anzeige. Rot: seit 7 Tagen keine Bewegung.',
  helps: 'Sehen, ab welchem Alter Anzeigen ohne Anfragen liegen bleiben — dort lohnt Erneuern oder Senken.',
  sizes: ['s', 'm', 'l'],
  defaultSize: 'm',
  sizeNotes: {
    s: 'Die Zahl der kalten Anzeigen mit kleinem Diagramm.',
    m: 'Das Diagramm mit kurzer Legende.',
    l: 'Breites Diagramm, daneben die kalten Anzeigen mit Alter und Nachrichten.',
  },
  data: ['ads', 'ad-stats/current'],
});

/** The looks of this family in board order; a family of one for now. */
export const looks: readonly WidgetMeta[] = [AGE_INTEREST];
