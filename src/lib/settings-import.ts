import { api } from '@/lib/api/client';
import { readDevice, writeDevice } from '@/lib/device-setting';
import { BROWSER_KEYS } from '@/lib/store/browser-keys';

/**
 * One-time hand-over of the account-level keys this browser still holds to the server. A key leaves the browser only
 * after the server confirmed it (stored, or the account already had a value); a failed request keeps all of them for
 * the next start. Returns whether anything was handed over.
 */
export async function importBrowserSettings(): Promise<boolean> {
  const values: Record<string, string> = {};
  for (const { storageKey } of BROWSER_KEYS) {
    const raw = readDevice(storageKey);
    if (raw !== null) values[storageKey] = raw;
  }
  if (Object.keys(values).length === 0) return false;
  const { done } = await api.post<{ done: string[] }>('/api/settings/import', { values });
  for (const storageKey of done) writeDevice(storageKey, null);
  return done.length > 0;
}
