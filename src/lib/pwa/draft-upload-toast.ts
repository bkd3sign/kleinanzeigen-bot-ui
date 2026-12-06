import type { DraftUploadResult } from './draft-store';

export interface DraftUploadToast {
  type: 'success' | 'error' | 'info';
  message: string;
}

export const OFFLINE_MESSAGE = 'Keine Verbindung – die Entwürfe bleiben auf dem Gerät und werden später hochgeladen';

/** What the user is told after an upload pass (button, app start and „online“ share the wording). */
export function draftUploadToast(result: DraftUploadResult): DraftUploadToast {
  if (result.unavailable) return { type: 'error', message: 'Hochladen ist gerade nicht möglich – öffne die App neu und versuche es noch einmal' };
  if (result.needsLogin) return { type: 'info', message: 'Zum Hochladen der Offline-Entwürfe bitte anmelden' };
  if (result.offline && result.uploaded === 0) return { type: 'info', message: OFFLINE_MESSAGE };
  if (result.pending) return { type: 'info', message: 'Der Upload läuft im Hintergrund weiter' };
  if (result.failed > 0) return { type: 'error', message: `${result.failed} ${result.failed === 1 ? 'Entwurf konnte' : 'Entwürfe konnten'} nicht hochgeladen werden` };
  if (result.uploaded > 0) return { type: 'success', message: `${result.uploaded} ${result.uploaded === 1 ? 'Entwurf' : 'Entwürfe'} hochgeladen` };
  return { type: 'info', message: 'Es gibt nichts hochzuladen' };
}
