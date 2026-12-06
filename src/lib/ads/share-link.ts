type Notify = (type: 'success' | 'error', message: string) => void;

/** Old-style copy for pages without the async clipboard (plain HTTP): a selected, hidden textarea. */
function copyWithTextarea(text: string): boolean {
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.appendChild(field);
  try {
    field.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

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
  const secure = typeof window === 'undefined' || window.isSecureContext !== false;
  if (secure) {
    try {
      await navigator.clipboard.writeText(url);
      notify('success', 'Link kopiert');
      return;
    } catch {
      // Denied or unavailable: the textarea route below is the last try.
    }
  }
  if (copyWithTextarea(url)) {
    notify('success', 'Link kopiert');
    return;
  }
  notify('error', secure
    ? `Link konnte nicht kopiert werden – Link: ${url}`
    : `Teilen geht nur über HTTPS – Link: ${url}`);
}
