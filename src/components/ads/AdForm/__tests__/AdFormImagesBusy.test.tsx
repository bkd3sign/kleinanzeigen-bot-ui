import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import type { Catalog } from '@/types/catalog';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  toast: vi.fn(),
  showConfirm: vi.fn(),
  normalizeImages: vi.fn(),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), upload: vi.fn() },
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, usePathname: () => '/ads/new', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/images/normalize-client', () => ({ normalizeImages: mocks.normalizeImages }));
vi.mock('@/components/ui/Modal/Modal', async (importOriginal) => ({ ...(await importOriginal<object>()), showConfirm: mocks.showConfirm }));
vi.mock('@/components/ui/Toast/ToastProvider', () => ({ useToast: () => ({ toast: mocks.toast }), ToastProvider: ({ children }: { children: React.ReactNode }) => children }));

import { AdForm } from '../AdForm';
import { takeLeaveSentinel } from '@/lib/navigation/leave-guard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

const saveButton = () => Array.from(host.querySelectorAll<HTMLButtonElement>('button[type="submit"]'))[0];

beforeEach(async () => {
  Object.values(mocks.api).forEach((fn) => fn.mockReset());
  mocks.api.get.mockResolvedValue({});
  mocks.api.post.mockResolvedValue({});
  mocks.toast.mockReset();
  mocks.normalizeImages.mockReset();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => catalog })));
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <AdForm onSubmit={async () => {}} pendingFilesRef={{ current: [] }} />
      </QueryClientProvider>,
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
});

describe('AdForm while photos are being prepared', () => {
  it('blocks saving with a visible hint until normalization finished', async () => {
    let finish: (v: { files: File[]; errors: string[] }) => void = () => undefined;
    mocks.normalizeImages.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    expect(saveButton().disabled).toBe(false);

    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const heic = new File([new Uint8Array(8)], 'IMG_1.HEIC', { type: 'image/heic' });
    Object.defineProperty(input, 'files', { value: [heic], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });

    expect(saveButton().disabled).toBe(true);
    expect(host.textContent).toContain('Bilder werden noch vorbereitet');

    await act(async () => { finish({ files: [new File([new Uint8Array(8)], 'IMG_1.jpg', { type: 'image/jpeg' })], errors: [] }); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });

    expect(saveButton().disabled).toBe(false);
    expect(host.textContent).not.toContain('Bilder werden noch vorbereitet');
  });
});

describe('AdForm leave prompt while photos are being prepared', () => {
  it('counts the form as dirty so leaving asks before the photos are dropped', async () => {
    let finish: (v: { files: File[]; errors: string[] }) => void = () => undefined;
    mocks.showConfirm.mockResolvedValue(false);
    mocks.normalizeImages.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await act(async () => { root.unmount(); });
    root = createRoot(host);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <AdForm onSubmit={async () => {}} guardLeave pendingFilesRef={{ current: [] }} />
        </QueryClientProvider>,
      );
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    takeLeaveSentinel();
    vi.spyOn(window.history, 'back').mockImplementation(() => {});

    const leave = async () => {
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

    await leave();
    expect(mocks.showConfirm).not.toHaveBeenCalled();

    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [new File([new Uint8Array(8)], 'a.heic', { type: 'image/heic' })], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await leave();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);

    await act(async () => { finish({ files: [], errors: [] }); });
  });
});
