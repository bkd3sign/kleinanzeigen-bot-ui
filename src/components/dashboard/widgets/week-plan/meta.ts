import { firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  firstLook({
    id: 'week-plan',
    title: 'Nächste 7 Tage',
    category: 'time',
    description: 'Neueinstellungen, Preissenkungen und Ablaufdaten der nächsten sieben Tage.',
    helps: 'Die Woche planen und sehen, an welchem Tag viel ansteht.',
    sizes: ['s', 'm', 'l'],
    defaultSize: 'l',
    sizeNotes: {
      s: 'Die Tage nebeneinander zum Wischen.',
      m: 'Alle 7 Tage in einer Reihe, etwa 4 sichtbar, je Tag die Ereignisse; der Rest zum Wischen.',
      l: 'Alle 7 Tage nebeneinander, je Tag die Ereignisse.',
    },
    data: ['ads', 'ad-stats/current'],
  }),
];
