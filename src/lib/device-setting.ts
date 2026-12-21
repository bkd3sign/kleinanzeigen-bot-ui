// The one place that touches localStorage for values that stay on this device (list view, filters, columns).
// Storage can be unavailable (private mode, quota): reads answer null, writes are best-effort.

const listeners = new Set<() => void>();

export function readDevice(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Store `value`; null removes the key. Subscribers of the key re-read. */
export function writeDevice(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // persistence is best-effort
  }
  listeners.forEach((listener) => listener());
}

/** Called after a write in this tab and after a change from another tab. */
export function subscribeDevice(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = () => listener();
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}
