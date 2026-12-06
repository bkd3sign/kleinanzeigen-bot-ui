import type { LoginLoopState } from '@/lib/vnc/loop-state';

/** Texts for the Kleinanzeigen login redirect loop ("zu oft weitergeleitet"), shared by the login window and the Nachrichten page. */
export const LOGIN_LOOP_TEXT: Record<LoginLoopState, string> = {
  recovered: 'Der Kleinanzeigen-Login hing in einer Schleife. Die Login-Daten wurden zurückgesetzt – bitte jetzt erneut anmelden.',
  stuck: 'Kleinanzeigen-Login hängt in einer Schleife. Das Zurücksetzen hat nicht geholfen – bitte „Zurücksetzen und neu starten“ wählen.',
};

export const LOGIN_RESET_BUTTON = 'Zurücksetzen und neu starten';

export const LOGIN_RESET_CONFIRM = {
  title: 'Kleinanzeigen-Login zurücksetzen?',
  message: 'Die gespeicherte Anmeldung und die Login-Daten des Bot-Browsers werden gelöscht. Danach ist einmal eine neue Anmeldung nötig. Anzeigen und Einstellungen bleiben unverändert.',
  confirm: 'Zurücksetzen',
};
