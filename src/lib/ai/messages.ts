// Why an AI call failed, and the one German sentence the UI shows for it (toast, same text
// everywhere). Raw provider text never reaches the UI. Browser-safe: no server imports.

export type AiFailureReason =
  | 'limit'
  | 'auth'
  | 'rate'
  | 'timeout'
  | 'server'
  | 'empty'
  | 'network'
  | 'image-blocked'
  | 'model-unavailable'
  | 'reasoning-limit';

export const AI_FAILURE_MESSAGES: Record<AiFailureReason, string> = {
  limit: 'KI-Limit oder Guthaben erschöpft – Limit beim Anbieter erhöhen',
  auth: 'KI-Schlüssel ungültig – in den Einstellungen prüfen',
  rate: 'KI ist gerade ausgelastet – gleich nochmal versuchen',
  timeout: 'KI nicht erreichbar',
  server: 'KI nicht erreichbar',
  network: 'KI nicht erreichbar',
  empty: 'KI hat keine Antwort geliefert – bitte nochmal versuchen',
  'image-blocked': 'Die Fotos wurden vom KI-Anbieter abgelehnt – ohne Fotos nochmal versuchen',
  'model-unavailable':
    'Modell beim Anbieter nicht freigegeben (Datenschutz-Einstellung bei OpenRouter) – anderes Modell wählen',
  'reasoning-limit': 'Das KI-Modell denkt zu lange nach und liefert keine Antwort – in den Einstellungen ein Modell ohne Denkmodus wählen',
};

export const CATEGORY_NOT_FOUND_MESSAGE = 'Kategorie nicht erkannt – bitte wählen';

export const WITHOUT_PHOTOS_NOTICE = 'Ohne Fotos bestimmt – der KI-Anbieter hat die Fotos abgelehnt';

/** What the user is told when no category was chosen: the AI problem if there was one, else the generic hint. */
export function categoryFailureMessage(aiError: AiFailureReason | null): string {
  return aiError ? AI_FAILURE_MESSAGES[aiError] : CATEGORY_NOT_FOUND_MESSAGE;
}

/** Failures the user has to fix himself (key, balance, model choice): their message is shown even when Kleinanzeigen's chips are. */
export function isConfigFailure(reason: AiFailureReason | null): boolean {
  return reason === 'auth' || reason === 'limit' || reason === 'model-unavailable' || reason === 'reasoning-limit';
}

/**
 * The toast when no category was chosen: with usable Kleinanzeigen chips none (they are the answer),
 * except a failure the user has to fix; without chips the AI problem or the generic hint.
 */
export function noCategoryMessage(aiError: AiFailureReason | null, hasChips: boolean): string | null {
  if (!hasChips) return categoryFailureMessage(aiError);
  return aiError !== null && isConfigFailure(aiError) ? AI_FAILURE_MESSAGES[aiError] : null;
}

/** A message the generator hands to the client next to the ad; the client shows it as a toast. */
export interface GenerationNotice {
  type: 'error' | 'info';
  message: string;
}
