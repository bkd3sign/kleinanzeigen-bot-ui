import { firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  firstLook({
    id: 'top-ads',
    title: 'Top Anzeigen',
    category: 'performance',
    description: 'Deine Anzeigen mit den meisten Aufrufen auf Kleinanzeigen.',
    helps: 'Sehen, welche Anzeigen am besten laufen.',
    sizes: ['s', 'm', 'l'],
    defaultSize: 's',
    sizeNotes: {
      s: 'Die 3 Anzeigen mit den meisten Aufrufen.',
      m: 'Die 5 Anzeigen mit den meisten Aufrufen; Merkliste und Anfragen beim Überfahren.',
      l: 'Die 10 Anzeigen in zwei Spalten; Merkliste und Anfragen beim Überfahren.',
    },
    data: ['ads', 'ad-stats/current', 'ad-stats/chains'],
  }),
];
