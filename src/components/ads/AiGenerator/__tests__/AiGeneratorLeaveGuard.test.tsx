import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  showConfirm: vi.fn(),
  generate: vi.fn(),
  router: { push: vi.fn(), replace: vi.fn() },
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, usePathname: () => '/ads/ai', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/ui/Modal/Modal', async (importOriginal) => ({ ...(await importOriginal<object>()), showConfirm: mocks.showConfirm }));
vi.mock('@/components/ui/Toast/ToastProvider', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/hooks/useAds', () => ({
  useGenerateAd: () => ({ mutateAsync: mocks.generate }),
  useCreateAd: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('@/hooks/useCategories', () => ({ useCategoryName: () => () => '' }));
vi.mock('@/lib/api/client', () => ({ api: { upload: vi.fn(), get: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/ads/category-attributes-client', () => ({ loadCatalog: async () => ({ categories: {}, shared_attributes: {} }), loadedCatalog: () => null }));
// jsdom cannot decode images; the normalizer is covered by its own tests.
vi.mock('@/lib/images/normalize-client', () => ({ normalizeImages: async (files: File[]) => ({ files, errors: [] }) }));

import { AiGenerator } from '../AiGenerator';
import { takeLeaveSentinel } from '@/lib/navigation/leave-guard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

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

const type = async (el: HTMLTextAreaElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, value);
  await act(async () => { el.dispatchEvent(new Event('input', { bubbles: true })); });
};

beforeEach(async () => {
  mocks.showConfirm.mockReset();
  mocks.showConfirm.mockResolvedValue(false);
  mocks.generate.mockReset();
  takeLeaveSentinel();
  vi.spyOn(window.history, 'back').mockImplementation(() => {});
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<AiGenerator />); });
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
});

describe('AI page leave guard', () => {
  it('a fresh page leaves without prompt', async () => {
    await leaveByLink();
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });

  it('ai page dirty after the first prompt text', async () => {
    await type(host.querySelector('textarea')!, 'Sofa, grau');
    await leaveByLink();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
  });

  it('a prompt that was emptied again is clean', async () => {
    const textarea = host.querySelector('textarea')!;
    await type(textarea, 'Sofa');
    await type(textarea, '  ');
    await leaveByLink();
    expect(mocks.showConfirm).not.toHaveBeenCalled();
  });

  it('staged photos alone make the page dirty', async () => {
    const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'foto.jpg', { type: 'image/jpeg' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
    await leaveByLink();
    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
  });
});
