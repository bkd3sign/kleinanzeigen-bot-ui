import { ApiError } from '@/lib/api/client';

const GENERIC = 'Befehl konnte nicht wiederholt werden';

// The repeat route's own reasons are German sentences („Alle Anzeigen dieses Laufs …“, „Anzeige „x“ ist archiviert …“,
// „Ungültiger Bot-Befehl“); the other 4xx details („Keine Berechtigung“, „Auftrag nicht gefunden“) are not repeat reasons.
const GERMAN = /[äöüÄÖÜß„“]|\b(Anzeigen?|Keine|Alle|Ungültiger|nicht|inzwischen)\b/;

/**
 * Toast text of a failed „Wiederholen“: the German reason of a 4xx answer (the refusal of a partial publish), else the
 * German generic line — never an English route detail, a server error or a network message.
 */
export function repeatErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.status >= 400 && err.status < 500 && GERMAN.test(err.detail)) return err.detail;
  return GENERIC;
}
