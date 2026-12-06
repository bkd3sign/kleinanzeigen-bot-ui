import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { installMemoryStorage } from '@/lib/pwa/__tests__/push-fakes';
import type { OfflineDraft } from '@/lib/pwa/draft-store';

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  device: { platform: 'desktop-chromium' } as Record<string, unknown>,
  saveDraft: vi.fn(),
  listDrafts: vi.fn(),
  deleteDraft: vi.fn(),
  requestDraftSync: vi.fn(),
  hasRoomFor: vi.fn(),
  ensurePersistentStorage: vi.fn(),
  confirm: vi.fn(),
  prepare: vi.fn(),
  cacheCatalog: vi.fn(),
  catalogFails: false,
  hold: null as Promise<void> | null,
  loaded: null as unknown,
  catalog: {
    meta: {},
    shared_attributes: {},
    categories: { '210/217/damen': { category_name: 'Damenräder', group: 'Fahrräder', depth: 3, attributes: [], shared: [] } },
  },
}));

vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user, isLoading: false }) }));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => ({ isAiAvailable: false, isLoading: false }) }));
vi.mock('@/lib/pwa/install-prompt', () => ({ useDeviceInstall: () => mocks.device }));
vi.mock('@/lib/pwa/catalog-cache', () => ({ requestCatalogCache: (...args: unknown[]) => mocks.cacheCatalog(...args) }));
vi.mock('@/lib/ads/category-attributes-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ads/category-attributes-client')>()),
  loadCatalog: async () => {
    if (mocks.hold) await mocks.hold;
    if (mocks.catalogFails) throw new Error('Failed to fetch');
    mocks.loaded = mocks.catalog;
    return mocks.catalog;
  },
  loadedCatalog: () => mocks.loaded,
}));
vi.mock('@/lib/pwa/draft-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/pwa/draft-store')>()),
  saveDraft: mocks.saveDraft,
  listDrafts: mocks.listDrafts,
  deleteDraft: mocks.deleteDraft,
  requestDraftSync: mocks.requestDraftSync,
}));
vi.mock('@/lib/pwa/storage', () => ({ hasRoomFor: mocks.hasRoomFor, ensurePersistentStorage: mocks.ensurePersistentStorage }));
vi.mock('@/lib/images/prepare', () => ({
  preparingLabel: ({ done, total }: { done: number; total: number }) => `Bilder werden vorbereitet (${done}/${total})`,
  prepareImageBatch: (...args: unknown[]) => mocks.prepare(...args),
}));
vi.mock('@/lib/images/normalize-client', () => ({ makeThumbnail: async () => 'blob:thumb' }));
vi.mock('@/components/ads/CameraModal/CameraModal', () => ({ CameraModal: () => null }));
vi.mock('@/components/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui')>()),
  showConfirm: (...args: unknown[]) => mocks.confirm(...args),
}));

import OfflineDraftPage from '../page';
import { ToastProvider } from '@/components/ui/Toast/ToastProvider';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

const text = () => document.body.textContent ?? '';
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
const field = <T extends HTMLElement>(label: string): T => {
  const l = [...document.querySelectorAll('label')].find((el) => el.textContent?.includes(label));
  return document.getElementById(l!.getAttribute('for')!) as T;
};

async function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => { root.render(<QueryClientProvider client={client}><ToastProvider><OfflineDraftPage /></ToastProvider></QueryClientProvider>); });
  await act(async () => { await Promise.resolve(); });
}

async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function choose(el: HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function pickPhotos(files: File[]) {
  const input = document.querySelector<HTMLInputElement>('[data-testid="draft-file-input"]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await act(async () => { await Promise.resolve(); });
}

const click = (el: Element | undefined) => act(async () => { (el as HTMLElement).click(); });
const submit = () => click(button('Offline speichern'));
const photo = (name: string) => new File(['x'], name, { type: 'image/jpeg' });
const savedInput = () => mocks.saveDraft.mock.calls[0][0];

function savedDraft(overrides: Partial<OfflineDraft> = {}): OfflineDraft {
  return {
    id: 'd1', ownerId: 'u1', createdAt: '2026-11-28T10:00:00Z', updatedAt: '2026-11-28T10:00:00Z',
    title: 'Fahrrad', price: 80, priceType: 'NEGOTIABLE', description: '', images: [new Blob(['a'])],
    state: 'pending', ...overrides,
  };
}

beforeEach(() => {
  installMemoryStorage();
  localStorage.setItem('pwa-user-id', 'u1');
  mocks.user = null;
  mocks.device = { platform: 'desktop-chromium' };
  mocks.catalogFails = false;
  mocks.hold = null;
  mocks.loaded = null;
  mocks.cacheCatalog.mockReset();
  mocks.cacheCatalog.mockResolvedValue(true);
  mocks.saveDraft.mockReset();
  mocks.saveDraft.mockImplementation(async (input) => ({ ...savedDraft(), ...input }));
  mocks.listDrafts.mockReset();
  mocks.listDrafts.mockResolvedValue([]);
  mocks.deleteDraft.mockReset();
  mocks.deleteDraft.mockResolvedValue(undefined);
  mocks.requestDraftSync.mockReset();
  mocks.hasRoomFor.mockReset();
  mocks.hasRoomFor.mockResolvedValue(true);
  mocks.ensurePersistentStorage.mockReset();
  mocks.ensurePersistentStorage.mockResolvedValue(true);
  mocks.confirm.mockReset();
  mocks.confirm.mockResolvedValue(true);
  mocks.prepare.mockReset();
  mocks.prepare.mockImplementation(async (files: File[]) => ({ toAdd: files, capExceeded: false, messages: [] }));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('offline draft page', () => {
  it('requires prior login on device', async () => {
    localStorage.removeItem('pwa-user-id');
    await render();
    expect(text()).toContain('Bitte einmal online anmelden, um Offline-Entwürfe zu nutzen');
    expect(button('Offline speichern')).toBeUndefined();
    expect(document.querySelector('form')).toBeNull();
  });

  it("after A logs out, the sign-in hint shows and A's drafts are not listed", async () => {
    // The session end removes the owner (AuthContext); the sessionless page then has nobody to act as.
    localStorage.removeItem('pwa-user-id');
    mocks.listDrafts.mockResolvedValue([savedDraft()]);
    await render();
    expect(text()).toContain('Bitte einmal online anmelden, um Offline-Entwürfe zu nutzen');
    expect(text()).not.toContain('Fahrrad');
    expect(mocks.listDrafts).not.toHaveBeenCalled();
  });

  it('photo batches run one at a time, keep the 20-photo cap across batches and lock the controls meanwhile', async () => {
    let running = 0;
    let maxRunning = 0;
    const releases: (() => void)[] = [];
    const counts: number[] = [];
    mocks.prepare.mockImplementation(async (files: File[], current: number) => {
      counts.push(current);
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise<void>((resolve) => { releases.push(resolve); });
      running -= 1;
      const room = Math.max(0, 20 - current);
      return { toAdd: files.slice(0, room), capExceeded: files.length > room, messages: [] };
    });
    await render();
    const batch = (n: number, tag: string) => Array.from({ length: n }, (_, i) => photo(`${tag}${i}.jpg`));
    const settle = async () => {
      for (let i = 0; i < 4; i++) await act(async () => { await Promise.resolve(); });
    };

    await pickPhotos(batch(15, 'a'));
    // While the first batch runs the controls are locked and saving is blocked.
    expect(button('Foto aufnehmen')!.disabled).toBe(true);
    expect(button('Aus Galerie')!.disabled).toBe(true);
    expect(button('Offline speichern')!.disabled).toBe(true);
    await pickPhotos(batch(10, 'b')); // e.g. a camera hand-over arriving meanwhile
    expect(counts).toEqual([0]); // the second batch waits for the first

    await act(async () => { releases[0](); });
    await settle();
    expect(counts).toEqual([0, 15]); // the cap counts the first batch
    await act(async () => { releases[1](); });
    await settle();

    expect(maxRunning).toBe(1);
    expect(document.querySelectorAll('img')).toHaveLength(20);
    expect(text()).toContain('20/20');
    expect(button('Aus Galerie')!.disabled).toBe(true); // cap reached
    expect(button('Offline speichern')!.disabled).toBe(false);
  });

  it('uses the signed-in user when nothing is stored yet', async () => {
    localStorage.removeItem('pwa-user-id');
    mocks.user = { id: 'u7' };
    await render();
    expect(button('Offline speichern')).toBeDefined();
    expect(mocks.listDrafts).toHaveBeenCalledWith('u7');
  });

  it('saves draft with photos', async () => {
    await render();
    await type(field('Titel'), 'Fahrrad Herren');
    await type(field('Preis'), '80');
    await type(field('Beschreibung'), 'Gut erhalten, wenig gefahren.');
    await pickPhotos([photo('a.jpg'), photo('b.jpg'), photo('c.jpg')]);
    expect(document.querySelectorAll('img')).toHaveLength(3);

    await submit();

    expect(mocks.saveDraft).toHaveBeenCalledTimes(1);
    expect(savedInput()).toMatchObject({ ownerId: 'u1', type: 'OFFER', title: 'Fahrrad Herren', price: 80, priceType: 'NEGOTIABLE', description: 'Gut erhalten, wenig gefahren.' });
    expect(savedInput().images).toHaveLength(3);
    expect(mocks.ensurePersistentStorage).toHaveBeenCalledTimes(1);
    expect(mocks.requestDraftSync).toHaveBeenCalledTimes(1);
    expect(text()).toContain('Entwurf gespeichert – wird hochgeladen, sobald du online bist');
    // The form is empty again.
    expect(field<HTMLInputElement>('Titel').value).toBe('');
    expect(document.querySelectorAll('img')).toHaveLength(0);
  });

  it('saves every field the form offers: type, shipping, contact, affixes, interval and price reduction', async () => {
    await render();
    await type(field('Titel'), 'Fahrrad Herren 28 Zoll');
    await type(field('Preis'), '80');
    await choose(field('Preistyp'), 'FIXED');
    await type(field('Beschreibung'), 'Gut erhalten, wenig gefahren.');
    await click(button('Mittel'));
    await type(field('PLZ'), '10115');
    await type(field('Ort'), 'Berlin');
    await type(field('Straße/Nr.'), 'Hauptstraße 1');
    await type(field('Name'), 'Max');
    await type(field('Beschreibungs-Prefix'), 'Hallo!');
    await type(field('Beschreibungs-Suffix'), 'Gruß Max');
    await type(field('Republication-Intervall'), '14');
    await click(button('Preisreduktion aktiviert') ?? document.querySelector('[role="switch"]')!);
    await submit();

    expect(mocks.saveDraft).toHaveBeenCalledTimes(1);
    expect(savedInput()).toMatchObject({
      type: 'OFFER', title: 'Fahrrad Herren 28 Zoll', price: 80, priceType: 'FIXED',
      shipping_type: 'SHIPPING', shipping_options: expect.arrayContaining(['DHL_5']),
      contact_zipcode: '10115', contact_location: 'Berlin', contact_street: 'Hauptstraße 1', contact_name: 'Max',
      description_prefix: 'Hallo!', description_suffix: 'Gruß Max', republication_interval: 14,
    });
  });

  it('a wanted ad is stored as wanted without package options', async () => {
    await render();
    await type(field('Titel'), 'Suche Fahrrad Herren');
    await click(button('Ich suche'));
    await submit();
    expect(savedInput()).toMatchObject({ type: 'WANTED', title: 'Suche Fahrrad Herren' });
    expect(savedInput().shipping_options).toBeUndefined();
  });

  it('a draft with only photos is allowed', async () => {
    await render();
    await pickPhotos([photo('a.jpg')]);
    await submit();
    expect(mocks.saveDraft).toHaveBeenCalledTimes(1);
    expect(savedInput()).toMatchObject({ title: '', price: null });
  });

  it('rejects empty draft', async () => {
    await render();
    await submit();
    expect(mocks.saveDraft).not.toHaveBeenCalled();
    expect(text()).toContain('Gib einen Titel ein oder füge mindestens ein Foto hinzu');
  });

  it('rejects a title below 3 characters', async () => {
    await render();
    await type(field('Titel'), 'ab');
    await submit();
    expect(mocks.saveDraft).not.toHaveBeenCalled();
    expect(text()).toContain('mindestens 3 Zeichen');
  });

  it('shows quota warning when no room', async () => {
    mocks.hasRoomFor.mockResolvedValue(false);
    await render();
    await type(field('Titel'), 'Fahrrad Herren');
    await submit();
    expect(mocks.saveDraft).not.toHaveBeenCalled();
    expect(text()).toContain('nicht genug Speicherplatz');
  });

  it('shows an error and keeps the form when saving fails', async () => {
    mocks.saveDraft.mockRejectedValue(new Error('quota'));
    await render();
    await type(field('Titel'), 'Fahrrad Herren');
    await submit();
    expect(text()).toContain('Der Entwurf konnte nicht gespeichert werden');
    expect(field<HTMLInputElement>('Titel').value).toBe('Fahrrad Herren');
    expect(mocks.requestDraftSync).not.toHaveBeenCalled();
  });

  it('offline form enforces 65/4000 and shows counters', async () => {
    await render();
    const title = field<HTMLInputElement>('Titel');
    const description = field<HTMLTextAreaElement>('Beschreibung');
    expect(title.maxLength).toBe(65);
    expect(description.maxLength).toBe(4000);
    expect(text()).toContain('0 Zeichen (65 Zeichen übrig)');
    expect(text()).toContain('0 Zeichen (4.000 Zeichen übrig)');
    await type(title, 'Fahrrad');
    await type(description, 'Gut erhalten');
    expect(text()).toContain('7 Zeichen (58 Zeichen übrig)');
    expect(text()).toContain('12 Zeichen (3.988 Zeichen übrig)');
  });

  it('what publishing needs is a hint, never a block', async () => {
    await render();
    await type(field('Titel'), 'Rad');
    expect(text()).toContain('Zum Veröffentlichen noch nötig');
    expect(text()).toContain('Titel muss mindestens 10 Zeichen haben');
    expect(text()).toContain('min. 10');
    await submit();
    expect(mocks.saveDraft).toHaveBeenCalledTimes(1);
    expect(savedInput().title).toBe('Rad');
  });

  it('a long enough title and description leave only the missing price and category in the hint', async () => {
    await render();
    await type(field('Titel'), 'Fahrrad Herren 28 Zoll');
    await type(field('Beschreibung'), 'Gut erhalten, wenig gefahren.');
    await type(field('Preis'), '80');
    expect(text()).not.toContain('Titel muss mindestens');
    expect(text()).not.toContain('Beschreibung muss mindestens');
    expect(text()).not.toContain('Preis muss eine Zahl sein');
    expect(text()).toContain('Kategorie');
  });

  it('give away stores no price', async () => {
    await render();
    await type(field('Titel'), 'Fahrrad Herren');
    await type(field('Preis'), '80');
    await choose(field('Preistyp'), 'GIVE_AWAY');
    expect(field<HTMLInputElement>('Preis').disabled).toBe(true);
    await submit();
    expect(savedInput()).toMatchObject({ price: null, priceType: 'GIVE_AWAY' });
  });

  it('server-only helpers are not part of the form', async () => {
    await render();
    expect(text()).not.toContain('Preisvergleich');
    expect(text()).not.toContain('Drag & Drop');
    expect(document.querySelector('[data-testid="ai-generate"]')).toBeNull();
  });

  it('ios-safari shows install hint', async () => {
    mocks.device = { platform: 'ios-safari' };
    await render();
    expect(text()).toContain('Safari kann Offline-Entwürfe nach etwa 7 Tagen ohne Nutzung löschen – für sichere Entwürfe die App installieren (Teilen → Zum Home-Bildschirm).');
  });

  it('other platforms show no install hint', async () => {
    await render();
    expect(text()).not.toContain('Safari kann Offline-Entwürfe');
  });

  it('lists the saved drafts and deletes one after confirming', async () => {
    mocks.listDrafts.mockResolvedValue([savedDraft()]);
    await render();
    expect(text()).toContain('Fahrrad');
    expect(text()).toContain('1 Foto');
    mocks.listDrafts.mockResolvedValue([]);
    await act(async () => { (document.querySelector('[aria-label="Entwurf „Fahrrad“ löschen"]') as HTMLElement).click(); });
    await act(async () => { await Promise.resolve(); });
    expect(mocks.deleteDraft).toHaveBeenCalledWith('d1');
    expect(text()).not.toContain('Auf diesem Gerät gespeichert');
  });

  it('keeps the draft when the delete is not confirmed', async () => {
    mocks.confirm.mockResolvedValue(false);
    mocks.listDrafts.mockResolvedValue([savedDraft()]);
    await render();
    await act(async () => { (document.querySelector('[aria-label="Entwurf „Fahrrad“ löschen"]') as HTMLElement).click(); });
    expect(mocks.deleteDraft).not.toHaveBeenCalled();
  });

  it('renders without IndexedDB (listing fails)', async () => {
    mocks.listDrafts.mockRejectedValue(new Error('IndexedDB is not available'));
    await render();
    expect(button('Offline speichern')).toBeDefined();
  });
});

describe('offline draft page: category catalog', () => {
  const categoryInput = () => field<HTMLInputElement>('Kategorie');

  it('loads the catalog in the background, hands it to the worker and says it is available offline', async () => {
    await render();
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('Kategorien offline verfügbar ✓');
    expect(mocks.cacheCatalog).toHaveBeenCalledTimes(1);
    expect(categoryInput().disabled).toBe(false);
  });

  it('shows the loading state while the catalog is on its way, and the category stays usable', async () => {
    let release: () => void = () => undefined;
    mocks.hold = new Promise<void>((resolve) => { release = resolve; });
    await render();
    expect(text()).toContain('Kategorien werden geladen…');
    expect(categoryInput().disabled).toBe(false);
    await act(async () => { release(); });
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('Kategorien offline verfügbar ✓');
  });

  it('without the catalog the category and its attributes are off with the hint, everything else works', async () => {
    mocks.catalogFails = true;
    await render();
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('Kategorien noch nicht geladen – beim Übernehmen wählen');
    expect(categoryInput().disabled).toBe(true);
    expect(text()).not.toContain('Merkmale');
    expect(mocks.cacheCatalog).not.toHaveBeenCalled();

    await type(field('Titel'), 'Fahrrad Herren');
    await type(field('Preis'), '80');
    await submit();
    expect(mocks.saveDraft).toHaveBeenCalledTimes(1);
    expect(savedInput().category).toBeUndefined();
  });

  it('retries when the connection comes back', async () => {
    mocks.catalogFails = true;
    await render();
    await act(async () => { await Promise.resolve(); });
    expect(categoryInput().disabled).toBe(true);

    mocks.catalogFails = false;
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await act(async () => { await Promise.resolve(); });
    expect(text()).toContain('Kategorien offline verfügbar ✓');
    expect(categoryInput().disabled).toBe(false);
  });
});
