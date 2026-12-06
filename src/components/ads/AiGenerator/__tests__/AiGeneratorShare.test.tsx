import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  toast: vi.fn(),
  shared: { files: [] as File[], title: '', text: '', loading: false },
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => '/ads/ai', useSearchParams: () => new URLSearchParams('shared=abc') }));
vi.mock('@/components/ui/Toast/ToastProvider', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/hooks/useAds', () => ({
  useGenerateAd: () => ({ mutateAsync: mocks.generate }),
  useCreateAd: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('@/hooks/useSharedContent', () => ({ useSharedContent: () => mocks.shared }));
vi.mock('@/hooks/useCategories', () => ({ useCategoryName: () => () => '' }));
vi.mock('@/lib/api/client', () => ({ api: { upload: vi.fn(), get: vi.fn(), post: vi.fn() } }));
vi.mock('@/lib/ads/category-attributes-client', () => ({ loadCatalog: async () => ({ categories: {}, shared_attributes: {} }), loadedCatalog: () => null }));
vi.mock('@/lib/images/normalize-client', () => ({ normalizeImages: async (files: File[]) => ({ files, errors: [] }) }));

import { AiGenerator } from '../AiGenerator';
import { takeLeaveSentinel } from '@/lib/navigation/leave-guard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  mocks.generate.mockReset();
  mocks.toast.mockReset();
  mocks.shared = { files: [], title: '', text: '', loading: false };
  takeLeaveSentinel();
  URL.createObjectURL = vi.fn(() => 'blob:test');
  URL.revokeObjectURL = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

const mount = async () => {
  await act(async () => { root.render(<AiGenerator />); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

describe('AI page with a share (?shared=<id>)', () => {
  it('AI page stages shared photos without calling the API', async () => {
    mocks.shared = { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' }), new File(['y'], 'b.jpg', { type: 'image/jpeg' })], title: '', text: '', loading: false };
    await mount();
    expect(host.querySelectorAll('img[src="blob:test"]').length).toBe(2);
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it('AI path puts shared text into the prompt without calling the API', async () => {
    mocks.shared = { files: [], title: 'Fahrrad', text: 'Fast neu', loading: false };
    await mount();
    expect(host.querySelector('textarea')!.value).toBe('Fahrrad\nFast neu');
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it('shared text over the prompt limit is cut to 500 with a toast, never sent', async () => {
    mocks.shared = { files: [], title: 'Fahrrad', text: 'a'.repeat(900), loading: false };
    await mount();
    expect(host.querySelector('textarea')!.value).toHaveLength(500);
    expect(host.querySelector('textarea')!.value.startsWith('Fahrrad\n')).toBe(true);
    expect(mocks.toast).toHaveBeenCalledWith('info', expect.stringContaining('500'));
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it('waits for the share before touching the prompt', async () => {
    mocks.shared = { files: [], title: 'Fahrrad', text: 'Fast neu', loading: true };
    await mount();
    expect(host.querySelector('textarea')!.value).toBe('');
  });

  it('while the shared photos are still being prepared: progress is shown and „Generieren“ stays off, even with a prompt', async () => {
    mocks.shared = { files: [], title: '', text: '', loading: true };
    await mount();
    expect(host.textContent).toContain('Geteilte Bilder werden vorbereitet …');
    const textarea = host.querySelector('textarea')!;
    const proto = HTMLTextAreaElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(textarea, 'Fahrrad');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const send = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Generieren'))!;
    expect(send.disabled).toBe(true);
    await act(async () => { send.click(); });
    expect(mocks.generate).not.toHaveBeenCalled();
    // Done: the progress line goes and the button works.
    mocks.shared = { files: [], title: '', text: '', loading: false };
    await mount();
    expect(host.textContent).not.toContain('Geteilte Bilder werden vorbereitet …');
    expect([...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Generieren'))!.disabled).toBe(false);
  });
});
