// Single source for the bot commands offered by BotActionsPanel and BotCommandsModal.

export interface BotCommandOption {
  type: 'select_or_custom' | 'checkbox';
  name: string;
  label: string;
  choices?: string[];
  /** Choice → bot feature it needs (see useBotCommands.hasFeature); hidden when missing. */
  choiceFeatures?: Record<string, string>;
  default?: string;
  customPlaceholder?: string;
}

export interface BotCommand {
  id: string;
  title: string;
  description: string;
  /** SVG path data (24×24 viewBox). */
  icon: string[];
  endpoint: string;
  method?: 'GET' | 'POST';
  options: BotCommandOption[];
  /** Accepts the `verbose` flag (the panel offers a checkbox, the modal always sends it). */
  verbose?: boolean;
  /** Newer bot command — only offered when the installed binary supports it (useBotCommands). */
  requiresSupport?: boolean;
}

export interface BotCommandGroup {
  title: string;
  kind: 'file' | 'check' | 'terminal';
  icon: string[];
  commands: BotCommand[];
}

export const VERBOSE_OPTION: BotCommandOption = { type: 'checkbox', name: 'verbose', label: 'Verbose' };

const adsOption = (choices: string[]): BotCommandOption => ({
  type: 'select_or_custom', name: 'ads', label: 'Anzeigen', choices, default: choices[0], customPlaceholder: 'Anzeigen-ID(s) kommagetrennt',
});

const LOCK_ICON_BODY = 'M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2z';
const CHECK_ICON = ['M22 11.08V12a10 10 0 1 1-5.93-9.14', 'M22 4L12 14.01l-3-3'];

export const BOT_COMMAND_GROUPS: BotCommandGroup[] = [
  {
    title: 'Anzeigen',
    kind: 'file',
    icon: ['M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z'],
    commands: [
      { id: 'publish', title: 'Publish', icon: ['M22 2L11 13', 'M22 2l-7 20-4-9-9-4 20-7z'], description: 'Fällige Anzeigen veröffentlichen oder neu einstellen.', endpoint: '/api/bot/publish', verbose: true,
        options: [
          adsOption(['due', 'all', 'new', 'changed']),
          { type: 'checkbox', name: 'force', label: 'Erzwingen' },
          { type: 'checkbox', name: 'keep_old', label: 'Alte behalten' },
        ] },
      { id: 'draft', title: 'Draft', icon: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6'], description: 'Neue Anzeigen als Entwurf bei Kleinanzeigen speichern.', endpoint: '/api/bot/draft', verbose: true, requiresSupport: true,
        options: [adsOption(['new'])] },
      { id: 'update', title: 'Update', icon: ['M23 4v6h-6', 'M1 20v-6h6', 'M3.51 9a9 9 0 0 1 14.85-3.36L23 10', 'M20.49 15a9 9 0 0 1-14.85 3.36L1 14'], description: 'Bestehende Anzeigen mit lokalen Änderungen aktualisieren.', endpoint: '/api/bot/update', verbose: true,
        options: [adsOption(['changed', 'all'])] },
      { id: 'extend', title: 'Extend', icon: ['M12 2v10l4.5 4.5', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z'], description: 'Laufzeit von Anzeigen verlängern.', endpoint: '/api/bot/extend', verbose: true,
        options: [adsOption(['all'])] },
      { id: 'reserve', title: 'Reserve', icon: [LOCK_ICON_BODY, 'M7 11V7a5 5 0 0 1 10 0v4'], description: 'Anzeigen reservieren – ID, Alter und Merker bleiben erhalten.', endpoint: '/api/bot/reserve', verbose: true, requiresSupport: true,
        options: [adsOption(['all'])] },
      { id: 'activate', title: 'Activate', icon: [LOCK_ICON_BODY, 'M7 11V7a5 5 0 0 1 9.9-1'], description: 'Reservierung aufheben. Bei „all“ werden lokal inaktive Anzeigen übersprungen, per ID nicht.', endpoint: '/api/bot/activate', verbose: true, requiresSupport: true,
        options: [adsOption(['all'])] },
      { id: 'delete', title: 'Delete', icon: ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'], description: 'Anzeigen von Kleinanzeigen entfernen.', endpoint: '/api/bot/delete', verbose: true,
        options: [adsOption(['all'])] },
      { id: 'download', title: 'Download', icon: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'M7 10l5 5 5-5', 'M12 15V3'], description: 'Anzeigen herunterladen und als YAML speichern.', endpoint: '/api/bot/download', verbose: true,
        options: [{ ...adsOption(['new', 'all', 'drafts']), choiceFeatures: { drafts: 'download-drafts' } }] },
    ],
  },
  {
    title: 'Prüfen',
    kind: 'check',
    icon: CHECK_ICON,
    commands: [
      { id: 'verify', title: 'Verify', icon: CHECK_ICON, description: 'Konfiguration und Anzeigen auf Fehler prüfen.', endpoint: '/api/bot/verify', verbose: true, options: [] },
      { id: 'list', title: 'List', icon: ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'], description: 'Online-Anzeigen des Kontos mit ID, Status und Ablaufdatum auflisten.', endpoint: '/api/bot/list', verbose: true, requiresSupport: true, options: [] },
      { id: 'sync-status', title: 'Sync Status', icon: ['M21 12a9 9 0 1 1-2.64-6.36L21 8', 'M21 3v5h-5'], description: 'Online-Status und Ablaufdatum in die Anzeigendateien schreiben.', endpoint: '/api/bot/sync-status', verbose: true, requiresSupport: true, options: [adsOption(['all'])] },
      // No preset choices: the field for a category id or name opens at once.
      { id: 'fields', title: 'Fields', icon: ['M4 6h16', 'M4 12h10', 'M4 18h7'], description: 'Merkmale einer Kategorie bei Kleinanzeigen auslesen (JSON im Job-Log).', endpoint: '/api/bot/fields', verbose: true, requiresSupport: true,
        options: [{ type: 'select_or_custom', name: 'category', label: 'Kategorie', choices: [], default: '__custom__', customPlaceholder: 'Kategorie-ID, z. B. 210/217/zubehoer' }] },
      { id: 'status', title: 'Status', icon: ['M3 3v18h18', 'M18.7 8l-5.1 5.2-2.8-2.7L7 14.3'], description: 'Anzeigenstatus und Preisreduktions-Vorschau anzeigen.', endpoint: '/api/bot/status', options: [] },
      { id: 'diagnose', title: 'Diagnose', icon: ['M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3', 'M12 17h.01', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z'], description: 'Browser- und System-Diagnose ausführen.', endpoint: '/api/bot/diagnose', options: [] },
      { id: 'version', title: 'Version', icon: ['M12 2v4', 'M12 18v4', 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16V12', 'M12 8h.01'], description: 'Installierte Bot-Version anzeigen.', endpoint: '/api/bot/version', method: 'GET', options: [] },
    ],
  },
  {
    title: 'System',
    kind: 'terminal',
    icon: ['M12 2v4', 'M12 18v4', 'M4.93 4.93l2.83 2.83', 'M16.24 16.24l2.83 2.83', 'M2 12h4', 'M18 12h4', 'M4.93 19.07l2.83-2.83', 'M16.24 7.76l2.83-2.83'],
    commands: [
      { id: 'update-check', title: 'Update Check', icon: ['M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.78 7.78 5.5 5.5 0 0 1 7.78-7.78', 'M11.5 1.5l5 5', 'M16.5 6.5l-1.5 1.5'], description: 'Prüfen ob eine neue Bot-Version verfügbar ist.', endpoint: '/api/bot/update-check', options: [] },
      { id: 'update-content-hash', title: 'Content Hash', icon: ['M12 2L2 7l10 5 10-5-10-5z', 'M2 17l10 5 10-5', 'M2 12l10 5 10-5'], description: 'Content-Hashes aller Anzeigen neu berechnen.', endpoint: '/api/bot/update-content-hash', options: [] },
      { id: 'create-config', title: 'Create Config', icon: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M12 18v-6', 'M9 15h6'], description: 'Standard-Konfigurationsdatei erstellen.', endpoint: '/api/bot/create-config', options: [] },
    ],
  },
];

/** Groups with commands/choices the installed bot lacks removed (requiresSupport, choiceFeatures). */
export function supportedCommandGroups(
  supports: (command: string) => boolean,
  hasFeature: (feature: string) => boolean,
): BotCommandGroup[] {
  return BOT_COMMAND_GROUPS.map((group) => ({
    ...group,
    commands: group.commands
      .filter((cmd) => !cmd.requiresSupport || supports(cmd.id))
      .map((cmd) => ({
        ...cmd,
        options: cmd.options.map((opt) => (opt.choiceFeatures
          ? { ...opt, choices: opt.choices?.filter((c) => !opt.choiceFeatures?.[c] || hasFeature(opt.choiceFeatures[c])) }
          : opt)),
      })),
  }));
}
