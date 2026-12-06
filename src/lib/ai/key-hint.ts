/** Where a missing OpenRouter key is set, worded for the reader: admins open the settings, users ask an admin. */
export function aiKeyHint(isAdmin: boolean): string {
  return isAdmin ? 'API-Key unter Einstellungen → KI eintragen.' : 'Den API-Key trägt ein Admin unter Einstellungen → KI ein.';
}
