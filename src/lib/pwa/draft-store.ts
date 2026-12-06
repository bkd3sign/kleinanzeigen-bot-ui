// Offline drafts: written on the device while there is no network, uploaded later (Task 9).
// The IndexedDB layout is shared with public/pwa/sw-main.js, which repeats the constants below.
import type { DraftPriceType, OfflineDraftFields } from '@/lib/ads/offline-draft-fields';

export type { DraftPriceType };

export const DRAFT_DB = 'ka-bot-pwa';
// Drafts carry every ad field (OfflineDraftFields); all but the first four are optional, so the layout stays at v1.
export const DRAFT_DB_VERSION = 1;
export const DRAFT_STORE = 'drafts';
/** Background-sync tag and page → worker message that start an upload of every pending draft. */
export const DRAFT_SYNC_TAG = 'upload-drafts';
export const UPLOAD_DRAFTS_MESSAGE = 'UPLOAD_DRAFTS';
/** Last signed-in user on this device; drafts are only listed for them. */
export const PWA_USER_KEY = 'pwa-user-id';

export type OfflineDraft = OfflineDraftFields & {
  id: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  images: Blob[];
  state: 'pending' | 'uploading' | 'failed';
  error?: string;
};

// Records of the title/price/description-only form lack the optional ad fields and may carry a dead `uploadedImages`; both are read as they are.
export type DraftInput = Omit<OfflineDraft, 'id' | 'createdAt' | 'updatedAt' | 'state' | 'error'> & { id?: string };

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const request = indexedDB.open(DRAFT_DB, DRAFT_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(DRAFT_STORE)) db.createObjectStore(DRAFT_STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Opening IndexedDB failed'));
  });
}

function wrap<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

/** One transaction: the draft and its photos land together or not at all. */
async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const db = await openDb();
  try {
    const tx = db.transaction(DRAFT_STORE, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
    done.catch(() => undefined); // a failing `run` must not leave this as an unhandled rejection; the success path awaits it below
    const result = await run(tx.objectStore(DRAFT_STORE));
    await done;
    return result;
  } finally {
    db.close();
  }
}

/** Fired on this page whenever the drafts of the device may have changed (save, delete, an upload pass ended). */
export const DRAFTS_CHANGED_EVENT = 'kb:drafts-changed';
/** Detail the event may carry: the pass could not authenticate, so the drafts wait for a login. */
export interface DraftsChangedDetail { needsLogin?: boolean }

export function notifyDraftsChanged(detail?: DraftsChangedDetail): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DRAFTS_CHANGED_EVENT, { detail }));
}

/** A random UUID v4; the server accepts only UUIDs, so the fallback must be one too. */
function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** New drafts start `pending`; saving an existing id keeps `createdAt` and what was already uploaded. */
export async function saveDraft(input: DraftInput): Promise<OfflineDraft> {
  return withStore('readwrite', async (store) => {
    const existing = input.id ? ((await wrap(store.get(input.id))) as OfflineDraft | undefined) : undefined;
    const now = new Date().toISOString();
    const { id: inputId, ...fields } = input;
    const draft: OfflineDraft = {
      ...fields,
      id: existing?.id ?? inputId ?? newId(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      state: 'pending',
    };
    await wrap(store.put(draft));
    return draft;
  });
}

/** Oldest first, so uploads and the list keep the order the drafts were written in. */
export async function listDrafts(ownerId: string): Promise<OfflineDraft[]> {
  const all = await withStore('readonly', (store) => wrap(store.getAll() as IDBRequest<OfflineDraft[]>));
  return all.filter((d) => d.ownerId === ownerId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function deleteDraft(id: string): Promise<void> {
  await withStore('readwrite', (store) => wrap(store.delete(id)));
  notifyDraftsChanged();
}

export async function countDrafts(ownerId: string): Promise<number> {
  return (await listDrafts(ownerId)).length;
}

/** Total photo bytes of a draft input, for the storage check before saving. */
export function draftBytes(images: Blob[]): number {
  return images.reduce((sum, blob) => sum + blob.size, 0);
}

/**
 * Asks the worker to upload the pending drafts: Background Sync where the browser has it (Android Chrome),
 * otherwise a message the worker answers right away. Never throws — without a worker the app uploads on its next start.
 */
export async function requestDraftSync(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    if (!registration) return;
    const sync = (registration as ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } }).sync;
    if (sync) {
      await sync.register(DRAFT_SYNC_TAG);
      return;
    }
    (registration.active ?? navigator.serviceWorker.controller)?.postMessage({ type: UPLOAD_DRAFTS_MESSAGE });
  } catch {
    // Registration refused (permission, private mode): the next app start uploads instead.
  }
}

export interface DraftUploadResult {
  uploaded: number;
  failed: number;
  /** The upload keeps running in the background; no result within the wait. */
  pending?: boolean;
  /** No service worker controls this page, so nothing could be started. */
  unavailable?: boolean;
  /** The worker could not renew the session (refresh cookie gone): the drafts wait until the user signs in again. */
  needsLogin?: boolean;
  /** The server could not be reached: the drafts stay on the device and the next pass uploads them. */
  offline?: boolean;
}

const UPLOAD_RESULT_WAIT_MS = 120_000;

/**
 * „Jetzt hochladen“: posts `UPLOAD_DRAFTS` to the worker with a reply port; the worker answers `{ uploaded, failed }` on `event.ports[0]`
 * when the pass is done. Uses the registration's active worker, since `navigator.serviceWorker.controller` is null right after „Neu laden“.
 */
export async function uploadDraftsNow(): Promise<DraftUploadResult> {
  const { promise, resolve } = Promise.withResolvers<DraftUploadResult>();
  const sw = typeof navigator === 'undefined' || !('serviceWorker' in navigator)
    ? undefined
    : await navigator.serviceWorker.getRegistration?.().catch(() => undefined);
  const worker = sw?.active ?? null;
  if (!worker) return { uploaded: 0, failed: 0, unavailable: true };
  const channel = new MessageChannel();
  const timer = setTimeout(() => {
    channel.port1.close();
    resolve({ uploaded: 0, failed: 0, pending: true });
  }, UPLOAD_RESULT_WAIT_MS);
  channel.port1.onmessage = (event: MessageEvent<{ uploaded?: number; failed?: number; needsLogin?: boolean; offline?: boolean }>) => {
    clearTimeout(timer);
    channel.port1.close();
    notifyDraftsChanged(event.data?.needsLogin ? { needsLogin: true } : undefined);
    resolve({
      uploaded: event.data?.uploaded ?? 0,
      failed: event.data?.failed ?? 0,
      ...(event.data?.needsLogin ? { needsLogin: true } : {}),
      ...(event.data?.offline ? { offline: true } : {}),
    });
  };
  worker.postMessage({ type: UPLOAD_DRAFTS_MESSAGE }, [channel.port2]);
  return promise;
}
