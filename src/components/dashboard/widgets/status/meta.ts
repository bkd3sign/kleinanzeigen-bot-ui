import { firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  firstLook({
    id: 'status',
    title: 'Status',
    category: 'overview',
    description: 'Verteilung deiner Anzeigen nach Zustand.',
    helps: 'Erkennen, wie viele Anzeigen online, Entwurf oder abgelaufen sind.',
    sizes: ['s', 'm'],
    defaultSize: 's',
    sizeNotes: {
      s: 'Der Ring mit der Gesamtzahl; ein Zustand beim Überfahren oder Antippen.',
      m: 'Großer Ring, daneben eine Legende mit Anzahl, Anteil in % und Links zur gefilterten Anzeigenliste.',
    },
    data: ['ads', 'ad-stats/current'],
  }),
];
