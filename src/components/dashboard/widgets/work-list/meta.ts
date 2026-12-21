import { firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  firstLook({
    id: 'work-list',
    title: 'Heute bearbeiten',
    category: 'overview',
    description: 'Was bei deinen Anzeigen als Nächstes zu tun ist, mit der nächsten geplanten Automatisierung.',
    helps: 'Die dringendsten Aufgaben zuerst erledigen.',
    sizes: ['s', 'm', 'l'],
    defaultSize: 'm',
    sizeNotes: {
      s: 'Die 3 dringendsten Aufgaben mit Symbol und Aktion; die Hinweise zeigt die Karte ab M.',
      m: 'Bis zu 5 Aufgaben, weitere aufklappbar.',
      l: 'Bis zu 10 Aufgaben in zwei Spalten mit allen Hinweisen.',
    },
    data: ['ads', 'ad-stats/current', 'live:responder', 'live:schedules'],
  }),
];
