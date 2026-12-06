'use client';

import { saveDraft, requestDraftSync, draftBytes } from '@/lib/pwa/draft-store';
import { hasRoomFor } from '@/lib/pwa/storage';
import { draftFieldsFromForm } from '@/lib/ads/offline-draft-fields';
import type { AdCreateInput } from '@/validation/schemas';

export interface OfflineRescueResult {
  /** The draft was stored on the device and will upload automatically once online. */
  saved: boolean;
  /** Storing failed; the user keeps the form content and can retry. */
  error?: string;
}

const isOffline = (): boolean => typeof navigator !== 'undefined' && !navigator.onLine;

/**
 * Saves the current ad form as an offline draft when the device has no connection: every ad field and the pending photo files
 * move into the local draft store (same mapping as the offline form), the toast tells the user, and the regular upload pass
 * delivers it once online.
 */
export async function rescueAdAsOfflineDraft(
  userId: string,
  data: AdCreateInput,
  pendingFiles: File[],
): Promise<OfflineRescueResult> {
  if (!isOffline()) return { saved: false };
  try {
    const images: Blob[] = pendingFiles;
    if (!(await hasRoomFor(draftBytes(images)))) {
      return { saved: false, error: 'Keine Verbindung – und auf dem Gerät ist nicht genug Speicherplatz für den Offline-Entwurf. Bitte online erneut speichern.' };
    }
    await saveDraft({ ownerId: userId, ...draftFieldsFromForm(data), images });
    pendingFiles.length = 0;
    await requestDraftSync();
    return { saved: true };
  } catch {
    return { saved: false, error: 'Keine Verbindung – der Offline-Entwurf konnte nicht gespeichert werden. Deine Eingaben bleiben im Formular.' };
  }
}

export const OFFLINE_RESCUE_TOAST = 'Keine Verbindung – als Offline-Entwurf gespeichert. Er wird hochgeladen, sobald du wieder online bist.';
