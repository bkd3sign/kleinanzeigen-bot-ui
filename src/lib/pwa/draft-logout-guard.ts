import { showConfirm } from '@/components/ui/Modal/Modal';
import { countDrafts, deleteDraft, listDrafts, uploadDraftsNow } from './draft-store';
import { draftUploadToast, type DraftUploadToast } from './draft-upload-toast';
import type { LogoutGuard } from './logout-guards';

type Notify = (type: DraftUploadToast['type'], message: string) => void;

/**
 * Signing out would leave this user's offline drafts on the device with nobody to upload them: ask first.
 * „Hochladen“ signs out only when nothing is left afterwards; „Löschen und abmelden“ drops them; anything else stays.
 */
export function createDraftLogoutGuard(userId: string, notify: Notify): LogoutGuard {
  return async () => {
    let count: number;
    try {
      count = await countDrafts(userId);
    } catch {
      return true; // no IndexedDB, so there are no drafts on this device
    }
    if (count === 0) return true;

    let deleteChosen = false;
    const upload = await showConfirm(
      'Offline-Entwürfe noch nicht hochgeladen',
      `${count === 1 ? '1 Offline-Entwurf liegt' : `${count} Offline-Entwürfe liegen`} noch auf diesem Gerät und ${count === 1 ? 'ist' : 'sind'} nicht auf dem Server.`,
      'Hochladen',
      'Abbrechen',
      [
        'Hochladen braucht eine Verbindung; danach wirst du abgemeldet',
        'Löschen und abmelden: die Entwürfe auf diesem Gerät gehen verloren',
        // Drafts carry the whole ad, contact details included: say so on a possibly shared device
        'Die Entwürfe enthalten auch deine Kontaktdaten (Name, Adresse, Telefon). Auf einem fremden Gerät besser hochladen oder löschen',
      ],
      'accent',
      { text: 'Löschen und abmelden', href: '#', button: true, onSelect: () => { deleteChosen = true; } },
    );

    if (deleteChosen) {
      for (const draft of await listDrafts(userId)) await deleteDraft(draft.id);
      return true;
    }
    if (!upload) return false;

    const result = await uploadDraftsNow();
    const { type, message } = draftUploadToast(result);
    notify(type, message);
    // Drafts that did not make it (offline, failed, sign-in needed) keep the user here; they can choose again.
    return (await countDrafts(userId)) === 0;
  };
}
