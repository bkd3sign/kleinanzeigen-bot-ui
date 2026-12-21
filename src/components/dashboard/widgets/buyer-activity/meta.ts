import { firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

/** The looks of this family in board order; a family of one. */
export const looks: readonly WidgetMeta[] = [
  firstLook({
    id: 'buyer-activity',
    title: 'Wann schreiben Käufer?',
    category: 'time',
    description: 'Eingehende Nachrichten nach Wochentag und Stunde.',
    helps: 'Sehen, wann Käufer schreiben — dort lohnt es sich, online zu sein und schnell zu antworten.',
    sizes: ['s', 'm', 'l'],
    defaultSize: 'm',
    sizeNotes: {
      s: 'Die Heatmap aus Wochentag und Tageszeit mit der aktivsten Zeit darunter, schmaler.',
      m: 'Die Heatmap aus Wochentag und Tageszeit mit der aktivsten Zeit darunter.',
      l: 'Die Heatmap aus Wochentag und Tageszeit mit der aktivsten Zeit darunter.',
    },
    data: ['live:buyer-activity'],
  }),
];
