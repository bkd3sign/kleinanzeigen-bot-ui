import { firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  firstLook({
    id: 'kpis',
    title: 'Kennzahlen',
    category: 'overview',
    description: 'Laufende Jobs, bald ablaufende Anzeigen, Anzeigen mit Auto-Senkung und Aufrufe, jeweils mit Verlauf.',
    helps: 'Erkennen, wo sich etwas tut und was bald erneuert werden muss.',
    sizes: ['s', 'm', 'l'],
    defaultSize: 'm',
    sizeNotes: {
      s: 'Die vier Kacheln wie in M als 2 × 2, schmaler, der Verlauf hinter dem Wert.',
      m: 'Die vier Kacheln als 2 × 2 mit Verlauf.',
      l: 'Die vier Kacheln nebeneinander mit Hinweis, Trend und Verlauf über die ganze Breite.',
    },
    data: ['ads', 'ad-stats/current', 'ad-stats/totals', 'jobs/summary', 'live:jobs'],
  }),
];
