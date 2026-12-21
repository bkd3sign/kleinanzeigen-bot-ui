import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CATEGORIES } from '@/lib/store/storage-labels';
import type { AdminStorage, OwnStorage, WorkspaceSize } from '@/types/storage';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  admin: undefined as unknown,
  own: undefined as unknown,
}));
vi.mock('@/lib/api/client', () => ({ api: { get: mocks.get, post: mocks.post, delete: mocks.del } }));
vi.mock('@/hooks/useStorage', () => ({
  useAdminStorage: () => ({ data: mocks.admin }),
  useOwnStorage: () => ({ data: mocks.own }),
  invalidateStorage: vi.fn(),
}));

import { StorageSection } from '../StorageSection';
import { ToastProvider } from '@/components/ui';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

const size = (bytes: number, oldest: string | null = '2026-01-05T12:00:00.000Z'): WorkspaceSize => ({
  measuredAt: '2026-12-17T10:30:00.000Z',
  bytes,
  files: 12,
  categories: Object.fromEntries(CATEGORIES.map((c) => [c, { bytes: c === 'ads' ? bytes : 0, files: c === 'ads' ? 12 : 0, folders: [] as string[] }])) as WorkspaceSize['categories'],
  datasets: [],
  oldest,
});

const adminData = (over: Partial<AdminStorage> = {}): AdminStorage => ({
  retention: { ads: '1y', account: 'unlimited' },
  adCount: 40,
  estimates: { '1m': 156_000, '3m': 470_000, '6m': 940_000, '1y': 1_880_000, '2y': 3_760_000, '5y': 9_400_000, unlimited: null },
  accountEstimates: { '1m': 12_000, '6m': 72_000, '1y': 146_000, '2y': 292_000, '5y': 730_000, unlimited: null },
  users: [
    { id: 'anna', name: 'Anna', size: size(5_000_000), measuring: false, failed: false },
    { id: 'ben', name: 'Ben', size: null, measuring: true, failed: false },
  ],
  shared: { measuredAt: '2026-12-17T10:30:00.000Z', config: null, botLog: null, data: null, other: null, freeBytes: 9_000_000_000, totalBytes: 20_000_000_000, botBinaryBytes: null },
  measuringShared: false,
  sharedFailed: false,
  lowDisk: false,
  shorter: null,
  ...over,
});

let root: Root;
let host: HTMLElement;
const text = () => document.body.textContent ?? '';
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement | undefined;
const click = (el: Element | null | undefined) => act(async () => { (el as HTMLElement).click(); });
const selectFor = (label: string) => [...document.querySelectorAll('label')].find((l) => l.textContent?.includes(label))?.parentElement?.querySelector('select') as HTMLSelectElement;

async function choose(label: string, value: string) {
  const select = selectFor(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

async function render(admin: boolean) {
  const queryClient = new QueryClient();
  await act(async () => {
    root.render(<QueryClientProvider client={queryClient}><ToastProvider><StorageSection admin={admin} open onToggle={() => {}} /></ToastProvider></QueryClientProvider>);
  });
}

function type(value: string): void {
  const field = document.querySelector('[role="dialog"] input') as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  mocks.get.mockReset();
  mocks.post.mockReset().mockResolvedValue({});
  mocks.del.mockReset().mockResolvedValue({ cleared: true });
  mocks.admin = adminData();
  mocks.own = { size: size(2_500_000), measuring: false, failed: false, retention: { ads: '1y', account: 'unlimited' } } satisfies OwnStorage;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  document.body.replaceChildren();
});

describe('StorageSection, admin', () => {
  it('offers the periods of the decision, with the size estimate for the own ad count', async () => {
    await render(true);
    const ads = [...selectFor('Anzeigen').options].map((o) => o.textContent);
    expect(ads).toEqual(['1 Monat (ca. 152 KB)', '3 Monate (ca. 459 KB)', '6 Monate (ca. 918 KB)', '1 Jahr (ca. 1,8 MB)', '2 Jahre (ca. 3,6 MB)', '5 Jahre (ca. 9,0 MB)', 'Unbegrenzt']);
    expect([...selectFor('Konto und System').options].map((o) => o.textContent)).toEqual(['1 Monat (ca. 12 KB)', '6 Monate (ca. 70 KB)', '1 Jahr (ca. 143 KB)', '2 Jahre (ca. 285 KB)', '5 Jahre (ca. 713 KB)', 'Unbegrenzt']);
    expect(selectFor('Anzeigen').value).toBe('1y');
    expect(selectFor('Konto und System').value).toBe('unlimited');
  });

  it('shortening needs confirmation: the preview is shown first and nothing is saved before „Speichern“', async () => {
    mocks.post.mockImplementation(async (_url: string, body: { action: string }) => (
      body.action === 'preview' ? { preview: { entriesRemoved: 12, filesRemoved: 3, errors: 0 } } : {}
    ));
    await render(true);
    await choose('Anzeigen', '6m');

    expect(mocks.post).toHaveBeenCalledWith('/api/admin/storage', { action: 'preview', ads: '6m' });
    expect(mocks.post).not.toHaveBeenCalledWith('/api/admin/storage', expect.objectContaining({ action: 'retention' }));
    expect(text()).toContain('Kürzere Aufbewahrung speichern?');
    expect(text()).toContain('Dabei werden 12 Einträge aus 3 Dateien endgültig entfernt.');

    await click(button('Abbrechen'));
    expect(mocks.post).not.toHaveBeenCalledWith('/api/admin/storage', expect.objectContaining({ action: 'retention' }));

    await choose('Anzeigen', '6m');
    await click(button('Speichern'));
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/storage', { action: 'retention', ads: '6m', confirmed: true });
  });

  it('a longer period is saved without a question', async () => {
    await render(true);
    await choose('Anzeigen', '2y');
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/storage', { action: 'retention', ads: '2y' });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('says so when a shortening removes nothing', async () => {
    mocks.post.mockImplementation(async (_url: string, body: { action: string }) => (
      body.action === 'preview' ? { preview: { entriesRemoved: 0, filesRemoved: 0, errors: 0 } } : {}
    ));
    await render(true);
    await choose('Konto und System', '1y');
    expect(text()).toContain('Dabei wird nichts entfernt.');
  });

  it('„Jetzt aufräumen“ shows what goes before it removes; nothing to do ends without a dialog', async () => {
    mocks.post.mockImplementation(async (_url: string, body: { action: string }) => {
      if (body.action === 'preview') return { preview: { entriesRemoved: 0, filesRemoved: 0, errors: 0 } };
      return {};
    });
    await render(true);
    await click(button('Jetzt aufräumen'));
    expect(text()).toContain('Nichts aufzuräumen');
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    mocks.post.mockImplementation(async (_url: string, body: { action: string }) => {
      if (body.action === 'preview') return { preview: { entriesRemoved: 5, filesRemoved: 1, errors: 0 } };
      return { removed: { entriesRemoved: 5, filesRemoved: 1, errors: 0 } };
    });
    await click(button('Jetzt aufräumen'));
    expect(text()).toContain('Dabei werden 5 Einträge aus 1 Datei endgültig entfernt.');
    await click(button('Aufräumen'));
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/storage', { action: 'cleanup' });
    expect(text()).toContain('Aufgeräumt: 5 Einträge entfernt');
  });

  it('lists every user with size, shows a measurement underway, and clears one user\'s history only after the phrase', async () => {
    await render(true);
    expect(text()).toContain('Beim Löschen eines Nutzers wird sein ganzer Arbeitsbereich entfernt, auch Anzeigen und Bilder.');
    expect(text()).toContain('Anna');
    expect(text()).toContain('4,8 MB');
    expect(text()).toContain('Wird gemessen …');

    const rows = [...document.querySelectorAll('tbody tr')];
    expect(rows[0].querySelectorAll('button')).toHaveLength(1);
    await click(rows[0].querySelector('button[aria-label="Aktionen"]'));
    expect(button('Übersicht')).toBeDefined();
    await click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Verlauf löschen'));
    expect(text()).toContain('Den Verlauf von Anna löschen?');
    expect(text()).toContain('Der Verlauf von Anna wird gelöscht. Tippe „VERLAUF LÖSCHEN“ zur Bestätigung.');
    expect(text()).toContain('Gelöscht: alle Verlaufsdaten (Statistik, Ruf, Kontingent, Preisvorschläge, Nachrichten, Bot-Läufe). Zahlen fehlen bis zum nächsten Abgleich.');
    expect(text()).toContain('Bleibt: Anzeigen, Bilder, Entwürfe, Einstellungen.');
    expect([...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Verlauf löschen')?.hasAttribute('disabled')).toBe(true);
    await act(async () => { type('VERLAUF LÖSCHEN'); });
    await click([...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Verlauf löschen'));
    expect(mocks.post).toHaveBeenCalledWith('/api/admin/storage', { action: 'clear-history', confirm: 'VERLAUF LÖSCHEN', userId: 'anna' });
  });

  it('warns about low disk space and names what a shorter period would free', async () => {
    mocks.admin = adminData({ lowDisk: true, shorter: { option: '6m', entriesRemoved: 400, filesRemoved: 7 } });
    await render(true);
    expect(text()).toContain('Wenig freier Speicherplatz');
    expect(text()).toContain('„Anzeigen“ auf 6 Monate würde 400 Einträge aus 7 Dateien freigeben. Wenig Platz löst kein automatisches Löschen aus.');
  });
});

describe('StorageSection, own', () => {
  it('shows the own size and oldest entry and never the other users', async () => {
    await render(false);
    expect(text()).toContain('Dein Arbeitsbereich belegt 2,4 MB · ältester Verlaufseintrag 5.1.2026.');
    expect(text()).not.toContain('Anna');
    expect(document.querySelector('select')).toBeNull();
  });

  it('user deletes own history with "VERLAUF LÖSCHEN"', async () => {
    await render(false);
    await click(button('Verlauf löschen …'));
    expect(text()).toContain('Deinen Verlauf löschen?');
    expect(text()).toContain('Dein Verlauf wird gelöscht.');
    const confirm = () => [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Verlauf löschen') as HTMLButtonElement;
    expect(confirm().disabled).toBe(true);
    await act(async () => { type('verlauf löschen'); });
    expect(confirm().disabled).toBe(true);
    expect(mocks.del).not.toHaveBeenCalled();
    await act(async () => { type('VERLAUF LÖSCHEN'); });
    await click(confirm());
    expect(mocks.del).toHaveBeenCalledWith('/api/data/history', { confirm: 'VERLAUF LÖSCHEN' });
    expect(text()).toContain('Verlauf gelöscht');
  });

  it('the overview lists every category and says what the app does with it', async () => {
    await render(false);
    await click(button('Übersicht'));
    for (const label of ['Anzeigen (Dateien und Bilder)', 'Heruntergeladene Anzeigen', 'Archiv', 'Entwürfe', 'Verlauf', 'Vorschaubilder', 'Browser-Profile', 'Diagnose', 'Protokolle', 'Sonstiges', 'Gesamt']) {
      expect(text()).toContain(label);
    }
    expect(text()).toContain('wird nie entfernt');
    expect(text()).toContain('nur auf dem Server löschbar');
    expect(text()).toContain('„Verlauf löschen“ entfernt ihn');
    expect(text()).not.toContain('wird nicht automatisch bereinigt');
    expect(text()).toContain('Stand:');
  });
});
