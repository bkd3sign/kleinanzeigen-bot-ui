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

/** Copies text via the async clipboard, falling back to the textarea route; false when both fail. */
export async function copyText(text: string): Promise<boolean> {
  if (typeof window === 'undefined' || window.isSecureContext !== false) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Denied or unavailable: the textarea route below is the last try.
    }
  }
  return copyWithTextarea(text);
}
