import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ConfirmExtra } from '@/components/ui/Modal/Modal';

const mocks = vi.hoisted(() => ({
  showConfirm: vi.fn(),
  countDrafts: vi.fn(),
  listDrafts: vi.fn(),
  deleteDraft: vi.fn(),
  uploadDraftsNow: vi.fn(),
}));
vi.mock('@/components/ui/Modal/Modal', () => ({ showConfirm: mocks.showConfirm }));
vi.mock('../draft-store', () => ({
  countDrafts: mocks.countDrafts,
  listDrafts: mocks.listDrafts,
  deleteDraft: mocks.deleteDraft,
  uploadDraftsNow: mocks.uploadDraftsNow,
}));

import { createDraftLogoutGuard } from '../draft-logout-guard';
import { logoutGuards, runLogoutGuards } from '../logout-guards';

const notify = vi.fn();
const guard = () => createDraftLogoutGuard('u1', notify);

/** The dialog answers with one of its three buttons. */
const answer = (choice: 'upload' | 'delete' | 'cancel') => {
  mocks.showConfirm.mockImplementation(async (...args: unknown[]) => {
    const extra = args[6] as ConfirmExtra;
    if (choice === 'delete') extra.onSelect?.();
    return choice === 'upload';
  });
};

beforeEach(() => {
  Object.values(mocks).forEach((m) => m.mockReset());
  notify.mockReset();
  logoutGuards.length = 0;
  mocks.countDrafts.mockResolvedValue(2);
  mocks.listDrafts.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
  mocks.uploadDraftsNow.mockResolvedValue({ uploaded: 2, failed: 0 });
});

describe('draft logout guard', () => {
  it('lets the logout through without asking when nothing is pending', async () => {
    mocks.countDrafts.mockResolvedValue(0);
    expect(await guard()()).toBe(true);
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });

  it('logout with pending drafts asks first, with the three choices', async () => {
    answer('cancel');
    expect(await guard()()).toBe(false);
    const [title, message, confirm, cancel, hints, , extra] = mocks.showConfirm.mock.calls[0] as [string, string, string, string, string[], unknown, ConfirmExtra];
    expect(title).toBe('Offline-Entwürfe noch nicht hochgeladen');
    expect(message).toContain('2 Offline-Entwürfe liegen noch auf diesem Gerät');
    expect([confirm, cancel, extra.text]).toEqual(['Hochladen', 'Abbrechen', 'Löschen und abmelden']);
    // The drafts hold contact details: the dialog says so before anyone leaves them on a shared device
    expect(hints.some((h) => h.includes('Kontaktdaten'))).toBe(true);
    expect(mocks.uploadDraftsNow).not.toHaveBeenCalled();
    expect(mocks.deleteDraft).not.toHaveBeenCalled();
  });

  it('Hochladen signs out once nothing is left', async () => {
    answer('upload');
    mocks.countDrafts.mockResolvedValueOnce(2).mockResolvedValueOnce(0);
    expect(await guard()()).toBe(true);
    expect(notify).toHaveBeenCalledWith('success', '2 Entwürfe hochgeladen');
  });

  it('Hochladen keeps the user signed in while drafts are left', async () => {
    answer('upload');
    mocks.uploadDraftsNow.mockResolvedValue({ uploaded: 0, failed: 0, needsLogin: true });
    mocks.countDrafts.mockResolvedValue(2);
    expect(await guard()()).toBe(false);
    expect(notify).toHaveBeenCalledWith('info', 'Zum Hochladen der Offline-Entwürfe bitte anmelden');
  });

  it('Hochladen while offline says so, keeps the drafts and the user can still choose „Löschen und abmelden“ next time', async () => {
    answer('upload');
    mocks.uploadDraftsNow.mockResolvedValue({ uploaded: 0, failed: 0, offline: true });
    expect(await guard()()).toBe(false);
    expect(notify).toHaveBeenCalledWith('info', expect.stringContaining('Keine Verbindung'));
    expect(mocks.deleteDraft).not.toHaveBeenCalled();

    answer('delete');
    expect(await guard()()).toBe(true);
  });

  it('Löschen und abmelden removes this user\'s drafts and signs out', async () => {
    answer('delete');
    expect(await guard()()).toBe(true);
    expect(mocks.deleteDraft.mock.calls).toEqual([['a'], ['b']]);
    expect(mocks.uploadDraftsNow).not.toHaveBeenCalled();
  });

  it('a device without IndexedDB signs out normally', async () => {
    mocks.countDrafts.mockRejectedValue(new Error('IndexedDB is not available'));
    expect(await guard()()).toBe(true);
  });

  it('runs inside the shared guard list', async () => {
    answer('cancel');
    logoutGuards.push(guard());
    expect(await runLogoutGuards()).toBe(false);
  });
});
