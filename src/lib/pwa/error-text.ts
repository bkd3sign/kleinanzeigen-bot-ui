import { ApiError } from '@/lib/api/client';

const FALLBACK = 'Das hat nicht geklappt';

/**
 * German text for a toast. The app's own errors carry German messages (thrown by our code or answered by the server);
 * what a browser throws (`TypeError: Failed to fetch`, `DOMException: NotAllowedError`, …) is English and never shown.
 */
export function germanErrorText(error: unknown): string {
  if (error instanceof ApiError) {
    return /^HTTP \d+$/.test(error.detail) ? `Der Server hat die Anfrage nicht angenommen (${error.detail})` : error.detail;
  }
  if (error instanceof TypeError) return 'Keine Verbindung zum Server – bitte später erneut versuchen';
  if (error instanceof DOMException) return FALLBACK;
  if (error instanceof Error && error.message && /[äöüßÄÖÜ]|\b(?:der|die|das|nicht|bitte|ist|auf|und)\b/.test(error.message)) return error.message;
  return FALLBACK;
}
