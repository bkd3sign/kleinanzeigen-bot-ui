const PERSISTED_KEY = 'pwa-storage-persisted';
/** Space that stays free after a save, so the browser does not hit its quota mid-write. */
const HEADROOM_BYTES = 50 * 1024 * 1024;

/**
 * Asks the browser once not to evict this origin's data (offline drafts). The answer is kept in localStorage;
 * a later call returns it without asking again.
 */
export async function ensurePersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  const known = localStorage.getItem(PERSISTED_KEY);
  if (known !== null) return known === '1';
  try {
    const granted = await navigator.storage.persist();
    localStorage.setItem(PERSISTED_KEY, granted ? '1' : '0');
    return granted;
  } catch {
    return false;
  }
}

/** False when `bytes` more would leave less than 50 MB of the quota; true where the estimate is unsupported. */
export async function hasRoomFor(bytes: number): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return true;
  try {
    const { usage, quota } = await navigator.storage.estimate();
    if (typeof quota !== 'number') return true;
    return quota - (usage ?? 0) - bytes >= HEADROOM_BYTES;
  } catch {
    return true;
  }
}

export interface StorageInfo {
  usage: number | null;
  quota: number | null;
  /** Whether the browser promised not to clear this data. */
  persisted: boolean;
}

/** Used / available storage and the persistence state, for the „Speicher“ row in the settings. */
export async function getStorageInfo(): Promise<StorageInfo> {
  if (typeof navigator === 'undefined' || !navigator.storage) return { usage: null, quota: null, persisted: false };
  try {
    const estimate = navigator.storage.estimate ? await navigator.storage.estimate() : {};
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    return { usage: estimate.usage ?? null, quota: estimate.quota ?? null, persisted };
  } catch {
    return { usage: null, quota: null, persisted: false };
  }
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1).replace('.', ',')} GB`;
}
