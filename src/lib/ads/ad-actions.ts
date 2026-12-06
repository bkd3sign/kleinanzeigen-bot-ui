import { api } from '@/lib/api/client';

type ToastFn = (type: 'success' | 'error' | 'info', message: string) => void;

// Trigger the live deletion of a published ad on Kleinanzeigen. The bot runs the
// deletion asynchronously, so we toast immediately (the job pill appears later).
// Shared by the list and card views so both behave identically.
export function triggerLiveDelete(adId: string, toast: ToastFn, onDone: () => void): void {
  toast('info', 'Löschen gestartet – der Bot entfernt das Inserat, das kann einen Moment dauern.');
  api
    .post('/api/bot/delete', { ads: adId })
    .then(onDone)
    .catch((err) => toast('error', err instanceof Error ? err.message : 'Fehler beim Löschen'));
}
