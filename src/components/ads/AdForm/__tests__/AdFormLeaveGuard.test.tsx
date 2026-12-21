import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import type { Catalog } from '@/types/catalog';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  showConfirm: vi.fn(),
  toast: vi.fn(),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), upload: vi.fn() },
  normalize: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, usePathname: () => '/ads/new', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/ui/Modal/Modal', async (importOriginal) => ({ ...(await importOriginal<object>()), showConfirm: mocks.showConfirm }));
vi.mock('@/lib/api/client', () => ({ api: mocks.api, ApiError: class extends Error {} }));
vi.mock('@/components/ui/Toast/ToastProvider', () => ({ useToast: () => ({ toast: mocks.toast }), ToastProvider: ({ children }: { children: React.ReactNode }) => children }));
// jsdom cannot decode images; the normalizer is covered by its own tests.
vi.mock('@/lib/images/normalize-client', () => ({ normalizeImages: (files: File[]) => mocks.normalize(files) }));

import { AdForm } from '../AdForm';
import { takeLeaveSentinel } from '@/lib/navigation/leave-guard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

type Props = Partial<React.ComponentProps<typeof AdForm>>;

async function renderForm(props: Props = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <AdForm onSubmit={async () => {}} guardLeave {...props} />
      </QueryClientProvider>,
    );
  });
  // let the catalog and the config queries settle
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

const leaveByLink = async () => {
  const a = document.createElement('a');
  a.href = '/ads';
  host.appendChild(a);
  const sink = (e: Event) => e.preventDefault();
  window.addEventListener('click', sink);
  await act(async () => { a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })); });
  await act(async () => { await Promise.resolve(); });
  window.removeEventListener('click', sink);
  a.remove();
};

const typeInto = async (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  await act(async () => { el.dispatchEvent(new Event('input', { bubbles: true })); });
};

beforeEach(async () => {
  Object.values(mocks.router).forEach((fn) => fn.mockReset());
  Object.values(mocks.api).forEach((fn) => fn.mockReset());
  mocks.api.get.mockImplementation(async (url: string) => (url === '/api/data/quota/current' ? null : {}));
  mocks.api.delete.mockResolvedValue({});
  mocks.api.post.mockResolvedValue({});
  mocks.showConfirm.mockReset();
  mocks.showConfirm.mockResolvedValue(false);
  mocks.normalize.mockReset();
  mocks.normalize.mockImplementation(async (files: File[]) => ({ files, errors: [] }));
  takeLeaveSentinel();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => catalog })));
  vi.spyOn(window.history, 'back').mockImplementation(() => {});
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AdForm leave guard', () => {
  it('clean form leaves without prompt', async () => {
    await renderForm();
    await leaveByLink();
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });
  it('typing makes the form dirty, reverting to the loaded value makes it clean again', async () => {
    await renderForm({ defaultValues: { title: 'Alt' } });
    const title = host.querySelector<HTMLInputElement>('input[name="title"]')!;
    await typeInto(title, 'Neu');
    await leaveByLink();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    mocks.showConfirm.mockClear();
    await typeInto(title, 'Alt');
    await leaveByLink();
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });

  it('a form that is not guarded (templates) never asks', async () => {
    await renderForm({ guardLeave: false });
    await typeInto(host.querySelector<HTMLInputElement>('input[name="title"]')!, 'Sofa');
    await leaveByLink();
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });

  it('image-only change asks (edit page: with the photo-safe copy)', async () => {
    await renderForm({ isEdit: true, adFile: 'ads/sofa/ad.yaml', defaultValues: { title: 'Sofa', images: ['a.jpg', 'b.jpg'] } });
    await leaveByLink();
    expect(mocks.showConfirm).not.toHaveBeenCalled();
    const remove = host.querySelector<HTMLButtonElement>('button[title="Bild entfernen"]')!;
    await act(async () => { remove.click(); });
    await act(async () => { await Promise.resolve(); });
    await leaveByLink();
    expect(mocks.showConfirm).toHaveBeenCalledWith('Nicht gespeicherte Änderungen verwerfen?', 'Hochgeladene oder gelöschte Fotos bleiben erhalten.', 'Verwerfen', 'Weiterbearbeiten');
  });

  it('edit page: while a photo is still being prepared the prompt never claims photos are kept', async () => {
    await renderForm({ isEdit: true, adFile: 'ads/sofa/ad.yaml', defaultValues: { title: 'Sofa', images: ['a.jpg', 'b.jpg'] } });
    await act(async () => { host.querySelector<HTMLButtonElement>('button[title="Bild entfernen"]')!.click(); });
    let finish!: () => void;
    mocks.normalize.mockImplementationOnce((files: File[]) => new Promise((resolve) => { finish = () => resolve({ files, errors: [] }); }));
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'foto.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await leaveByLink();
    expect(mocks.showConfirm).toHaveBeenCalledWith('Änderungen verwerfen?', 'Deine Eingaben auf dieser Seite gehen verloren.', 'Verwerfen', 'Weiterbearbeiten');
    await act(async () => { finish(); });
  });

  it('image-only change asks on a new ad (photo chosen, not uploaded yet)', async () => {
    const pendingFilesRef = { current: [] as File[] };
    await renderForm({ pendingFilesRef });
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'foto.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
    expect(pendingFilesRef.current).toHaveLength(1);
    await leaveByLink();
    expect(mocks.showConfirm).toHaveBeenCalledWith('Änderungen verwerfen?', 'Deine Eingaben auf dieser Seite gehen verloren.', 'Verwerfen', 'Weiterbearbeiten');
  });

  it('catalog-only change (category picked in the picker) asks', async () => {
    await renderForm();
    await leaveByLink();
    expect(mocks.showConfirm).not.toHaveBeenCalled();

    const field = host.querySelector<HTMLInputElement>('input[placeholder="Kategorie wählen…"]')!;
    await act(async () => { field.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    const clickButton = async (name: string) => {
      // An option's name is its first span (the child count follows it).
      const button = Array.from(document.body.querySelectorAll<HTMLButtonElement>('button')).find((b) => (b.getAttribute('aria-label') ?? b.querySelector('span')?.textContent ?? b.textContent ?? '').trim() === name);
      if (!button) throw new Error(`no button "${name}"`);
      await act(async () => { button.click(); });
    };
    for (const step of ['Auto, Rad & Boot', 'Autos', 'BMW', 'Weitere 3er', 'Kategorie bestätigen']) await clickButton(step);
    expect(host.querySelector<HTMLInputElement>('input[placeholder="Kategorie wählen…"]')!.value).toContain('3er');

    await leaveByLink();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
  });

  it('a form that opens with an AI-generated ad (unsavedStart) asks although nothing was typed', async () => {
    await renderForm({ unsavedStart: true, defaultValues: { title: 'KI-Titel' } });
    await leaveByLink();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
  });
});
