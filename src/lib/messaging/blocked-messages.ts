/** Shared by the server (503 answer) and the page (view text): no imports, safe on both sides. */
export type BlockReason = 'profile-busy' | 'refused';
export type ProfileOwner = 'bot' | 'login-window';

export const BLOCKED_MESSAGES = {
  bot: 'Ein Bot-Lauf nutzt gerade den Browser, und ohne Browser lässt Kleinanzeigen keinen Abruf zu. Die Nachrichten laden automatisch, sobald er fertig ist.',
  'login-window': 'Das Login-Fenster nutzt gerade den Browser. Schließ es, dann laden die Nachrichten automatisch.',
  refused: 'Kleinanzeigen lehnt den Abruf gerade ab. Neuer Versuch läuft automatisch.',
} as const;
