import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AppDraftItem, OfflineDraftItem } from '@/types/ad';

const mocks = vi.hoisted(() => ({
  appDrafts: [] as unknown[],
  offlineDrafts: [] as unknown[],
  push: vi.fn(),
  toast: vi.fn(),
  showConfirm: vi.fn(),
  deleteOffline: vi.fn(),
  discard: vi.fn(),
  countDrafts: vi.fn(),
  uploadDraftsNow: vi.fn(),
  prepare: vi.fn(),
}));

vi.mock('@/hooks/useTransitionRouter', () => ({ useTransitionRouter: () => ({ push: mocks.push }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/hooks/useCategories', () => ({ useCategoryName: () => (id: string) => `Kategorie ${id}` }));
vi.mock('@/hooks/useSaveData', () => ({ useSaveData: () => false }));
vi.mock('@/hooks/useAds', () => ({
  useAppDrafts: () => ({ data: { drafts: mocks.appDrafts } }),
  useOfflineDrafts: () => ({ data: { drafts: mocks.offlineDrafts } }),
  useDiscardAppDraft: () => ({ mutateAsync: mocks.discard }),
  useDeleteOfflineDraft: () => ({ mutateAsync: mocks.deleteOffline }),
}));
vi.mock('@/components/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui')>()),
  showConfirm: mocks.showConfirm,
  useToast: () => ({ toast: mocks.toast }),
}));
vi.mock('@/lib/pwa/draft-store', () => ({ DRAFTS_CHANGED_EVENT: 'kb:drafts-changed', countDrafts: mocks.countDrafts, uploadDraftsNow: mocks.uploadDraftsNow }));
vi.mock('@/lib/ads/offline-draft-client', () => ({ prepareOfflineDraftTakeOver: mocks.prepare }));
vi.mock('@/lib/api/client', () => ({ api: { post: vi.fn() } }));

import { AppDraftsPanel } from '../AppDraftsPanel';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const offline = (overrides: Partial<OfflineDraftItem> = {}): OfflineDraftItem => ({
  id: '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  createdAt: '2026-11-28T10:00:00.000Z',
  title: 'Fahrrad',
  price: 80,
  priceType: 'NEGOTIABLE',
  description: 'Gut',
  imageCount: 2,
  complete: true,
  images: ['img-0.jpg', 'img-1.jpg'],
  ...overrides,
});
const appDraft = (): AppDraftItem => ({ draft_id: '1', file: 'drafts/1/a.yaml.draft', title: 'Sofa', category: '99', price: 50, images: 1, first_image: 'a.jpg' });

let root: Root;
let host: HTMLElement;
const text = () => host.textContent ?? '';
const button = (label: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(label));

async function render({ expand = true } = {}) {
  const client = new QueryClient();
  await act(async () => { root.render(<QueryClientProvider client={client}><AppDraftsPanel /></QueryClientProvider>); });
  await act(async () => { await Promise.resolve(); });
  // The strip starts collapsed; most cases look at the rows.
  if (expand && button('Ansehen')) await act(async () => { button('Ansehen')!.click(); });
}

beforeEach(() => {
  Object.values(mocks).forEach((m) => { if (typeof m === 'function') (m as ReturnType<typeof vi.fn>).mockReset(); });
  mocks.appDrafts = [];
  mocks.offlineDrafts = [];
  mocks.countDrafts.mockResolvedValue(0);
  mocks.showConfirm.mockResolvedValue(true);
  mocks.deleteOffline.mockResolvedValue(undefined);
  mocks.prepare.mockResolvedValue(undefined);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('AppDraftsPanel', () => {
  it('the device count follows an upload pass that did not start from the panel (stale row gone)', async () => {
    mocks.offlineDrafts = [offline()];
    mocks.countDrafts.mockResolvedValue(1);
    await render();
    expect(text()).toContain('1 Entwurf noch auf diesem Gerät');

    // The start pass / a background run ended: the worker reports it, the row must not stay.
    mocks.countDrafts.mockResolvedValue(0);
    await act(async () => { window.dispatchEvent(new Event('kb:drafts-changed')); });
    await act(async () => { await Promise.resolve(); });
    expect(text()).not.toContain('noch auf diesem Gerät');
    expect(button('Jetzt hochladen')).toBeUndefined();
  });

  it('recounts when the app becomes visible again', async () => {
    mocks.countDrafts.mockResolvedValue(0);
    mocks.offlineDrafts = [offline()];
    await render();
    mocks.countDrafts.mockResolvedValue(2);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('2 Entwürfe noch auf diesem Gerät');
  });

  it('an offline pass shows the offline hint and keeps the row', async () => {
    mocks.countDrafts.mockResolvedValue(1);
    mocks.uploadDraftsNow.mockResolvedValue({ uploaded: 0, failed: 0, offline: true });
    await render();
    await act(async () => { button('Jetzt hochladen')!.click(); });
    await act(async () => { await Promise.resolve(); });
    expect(mocks.toast).toHaveBeenCalledWith('info', expect.stringContaining('Keine Verbindung'));
    expect(text()).toContain('1 Entwurf noch auf diesem Gerät');
  });

  it('an automatic pass that needs login shows the expired hint, a plain pass clears it', async () => {
    mocks.countDrafts.mockResolvedValue(1);
    await render();
    expect(text()).toContain('1 Entwurf noch auf diesem Gerät');
    expect(text()).not.toContain('Anmeldung abgelaufen');

    // The background pass (PwaHost) could not authenticate: the event carries the reason.
    await act(async () => { window.dispatchEvent(new CustomEvent('kb:drafts-changed', { detail: { needsLogin: true } })); });
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('Anmeldung abgelaufen, nach der Anmeldung wird automatisch hochgeladen');

    // A later pass without the reason clears the hint again.
    await act(async () => { window.dispatchEvent(new Event('kb:drafts-changed')); });
    await act(async () => { await Promise.resolve(); });
    expect(text()).not.toContain('Anmeldung abgelaufen');
  });

  it('hidden without drafts', async () => {
    await render();
    expect(host.innerHTML).toBe('');
  });

  it('starts as a collapsed strip with the count; „Ansehen“ opens the rows and „Zuklappen“ closes them', async () => {
    mocks.offlineDrafts = [offline()];
    await render({ expand: false });
    expect(text()).toContain('1 Entwurf zum Übernehmen');
    expect(text()).not.toContain('Fahrrad');
    expect(button('Ansehen')!.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { button('Ansehen')!.click(); });
    expect(text()).toContain('Fahrrad');
    await act(async () => { button('Zuklappen')!.click(); });
    expect(text()).not.toContain('Fahrrad');
  });

  it('lists app and offline drafts together with their source badge and a cookie-served thumbnail', async () => {
    mocks.appDrafts = [appDraft()];
    mocks.offlineDrafts = [offline()];
    await render();
    expect(text()).toContain('Sofa');
    expect(text()).toContain('Fahrrad');
    expect(text()).toContain('App');
    expect(text()).toContain('Offline');
    const thumbs = [...host.querySelectorAll('li img')].map((img) => img.getAttribute('src'));
    expect(thumbs[1]).toBe(
      `/api/images/file?file=${encodeURIComponent('.offline-drafts/3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f/draft.json')}&name=img-0.jpg&w=320`,
    );
  });

  it('a draft whose photos never all arrived names what is missing and can still be taken over (after a confirm) or deleted', async () => {
    mocks.offlineDrafts = [offline({ complete: false, images: ['', 'img-1.jpg'] })];
    mocks.showConfirm.mockResolvedValue(false);
    await render();
    expect(text()).toContain('1 von 2 Fotos angekommen');
    expect(button('Löschen')).toBeDefined();
    // Declined: nothing is taken over
    await act(async () => { button('Übernehmen')!.click(); });
    expect(mocks.showConfirm.mock.calls[0][0]).toBe('Nicht alle Fotos angekommen');
    expect(mocks.prepare).not.toHaveBeenCalled();
    // Confirmed: taken over with the photos that are there
    mocks.showConfirm.mockResolvedValue(true);
    await act(async () => { button('Übernehmen')!.click(); });
    expect(mocks.prepare).toHaveBeenCalledWith('3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f', { partial: true });
    expect(mocks.push).toHaveBeenCalledWith('/ads/new');
  });

  it('adopt navigates with draft id', async () => {
    mocks.offlineDrafts = [offline()];
    await render();
    await act(async () => { button('Übernehmen')!.click(); });
    expect(mocks.showConfirm).not.toHaveBeenCalled();
    expect(mocks.prepare).toHaveBeenCalledWith('3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f', { partial: false });
    expect(mocks.push).toHaveBeenCalledWith('/ads/new');
  });

  it('a failed adopt stays on the page with an error toast', async () => {
    mocks.offlineDrafts = [offline()];
    mocks.prepare.mockRejectedValue(new Error('Foto 1 konnte nicht geladen werden'));
    await render();
    await act(async () => { button('Übernehmen')!.click(); });
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith('error', 'Foto 1 konnte nicht geladen werden');
  });

  it('delete asks first', async () => {
    mocks.offlineDrafts = [offline()];
    mocks.showConfirm.mockResolvedValueOnce(false);
    await render();
    await act(async () => { button('Löschen')!.click(); });
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    expect(mocks.deleteOffline).not.toHaveBeenCalled();

    mocks.showConfirm.mockResolvedValueOnce(true);
    await act(async () => { button('Löschen')!.click(); });
    expect(mocks.deleteOffline).toHaveBeenCalledWith('3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f');
  });

  it('panel shows local pending count only on the device that holds them', async () => {
    mocks.countDrafts.mockResolvedValue(0);
    mocks.offlineDrafts = [offline()];
    await render();
    expect(text()).not.toContain('noch auf diesem Gerät');
    expect(button('Jetzt hochladen')).toBeUndefined();
    await act(async () => { root.unmount(); });
    root = createRoot(host);

    mocks.countDrafts.mockResolvedValue(2);
    await render();
    expect(mocks.countDrafts).toHaveBeenCalledWith('u1');
    expect(text()).toContain('2 Entwürfe noch auf diesem Gerät');
    expect(button('Jetzt hochladen')).toBeDefined();
  });

  it('the header count includes the drafts that only exist on this device (never „0“ above a waiting row)', async () => {
    mocks.countDrafts.mockResolvedValue(2);
    await render();
    expect(text()).toContain('2 Entwürfe zum Übernehmen');
    await act(async () => { root.unmount(); });
    root = createRoot(host);

    mocks.countDrafts.mockResolvedValue(1);
    mocks.offlineDrafts = [offline()];
    await render();
    expect(text()).toContain('2 Entwürfe zum Übernehmen');
  });

  it('the pending row alone keeps the panel visible; uploading shows a spinner and the result', async () => {
    mocks.countDrafts.mockResolvedValue(1);
    let release: (value: { uploaded: number; failed: number }) => void = () => {};
    mocks.uploadDraftsNow.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    await render();
    expect(text()).toContain('1 Entwurf noch auf diesem Gerät');

    await act(async () => { button('Jetzt hochladen')!.click(); });
    expect(button('Jetzt hochladen')!.disabled).toBe(true);

    mocks.countDrafts.mockResolvedValue(0);
    await act(async () => { release({ uploaded: 1, failed: 0 }); });
    await act(async () => { await Promise.resolve(); });
    expect(mocks.toast).toHaveBeenCalledWith('success', '1 Entwurf hochgeladen');
    expect(host.innerHTML).toBe('');
  });
});
