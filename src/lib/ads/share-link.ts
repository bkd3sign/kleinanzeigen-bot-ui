import { copyText } from '@/lib/clipboard';

type Notify = (type: 'success' | 'error', message: string) => void;

/**
 * Share sheet where the browser has one (phones), otherwise the link goes to the clipboard. A cancelled sheet is not an
 * error. Where nothing works the toast says why and shows the link, so it can still be copied by hand.
 */
export async function shareAdLink(url: string, notify: Notify): Promise<void> {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ url });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
  }
  if (await copyText(url)) {
    notify('success', 'Link kopiert');
    return;
  }
  const secure = typeof window === 'undefined' || window.isSecureContext !== false;
  notify('error', secure
    ? `Link konnte nicht kopiert werden – Link: ${url}`
    : `Teilen geht nur über HTTPS – Link: ${url}`);
}
