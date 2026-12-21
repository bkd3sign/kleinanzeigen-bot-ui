import { firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  firstLook({
    id: 'price-suggestion',
    title: 'Preis gegenüber Kleinanzeigen-Vorschlag',
    category: 'price',
    description: 'Wie weit der Preis jeder Anzeige über oder unter dem Preisvorschlag von Kleinanzeigen liegt.',
    helps: 'Zu teure Anzeigen finden, bevor sie liegen bleiben.',
    sizes: ['s', 'm', 'l'],
    defaultSize: 'm',
    sizeNotes: {
      s: 'Wie viele Anzeigen mehr als 10 % darüber liegen, dazu die 3 mit dem größten Abstand.',
      m: 'Alle Anzeigen mit Abstand in Prozent als Balken, die größten zuerst; in breiten Feldern zwei Spalten.',
      l: 'Alle Anzeigen in zwei Spalten, darunter dein Preis, der Vorschlag von Kleinanzeigen und die typische Spanne.',
    },
    data: ['ads', 'ad-stats/current', 'price-suggestions/latest'],
  }),
];
