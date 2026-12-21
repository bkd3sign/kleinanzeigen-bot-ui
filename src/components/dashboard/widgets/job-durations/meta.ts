import { anotherLook, firstLook, type WidgetMeta } from '@/lib/dashboard/widget-define';

const JOB_DURATIONS = firstLook({
  id: 'job-durations',
  look: 'bars',
  lookLabel: 'Balken',
  title: 'Bot-Jobs',
  category: 'account',
  description: 'Durchschnittliche Dauer je Bot-Befehl.',
  helps: 'Einschätzen, wie lange ein Lauf dauert.',
  sizes: ['s', 'm', 'l'],
  defaultSize: 's',
  sizeNotes: {
    s: 'Die 3 langsamsten Befehle als Balken mit Ø Dauer.',
    m: 'Bis zu 5 Befehle als Balken mit Ø Dauer; Läufe und Fehler beim Überfahren.',
    l: 'Alle Befehle als Balken mit Ø Dauer; Läufe und Fehler beim Überfahren.',
  },
  data: ['jobs/summary'],
});

/** The looks of this family in board order, its first look first. */
export const looks: readonly WidgetMeta[] = [
  JOB_DURATIONS,
  anotherLook(JOB_DURATIONS, {
    look: 'table',
    lookLabel: 'Tabelle',
    sizeNotes: {
      s: 'Die 3 langsamsten Befehle mit Ø Dauer als Tabelle.',
      m: 'Bis zu 5 Befehle mit Läufen, Ø Dauer und Fehlern als Tabelle.',
      l: 'Tabelle je Befehl: Läufe, Ø und längste Dauer, Fehler, letzter Lauf.',
    },
  }),
];
