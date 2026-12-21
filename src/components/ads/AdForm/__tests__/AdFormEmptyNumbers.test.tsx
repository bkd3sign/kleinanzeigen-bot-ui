// AdForm-level test: clearing optional number inputs must save (empty = bot default or 0),
// also when the cleared fields sit in the hidden price-reduction block. Harness follows AdFormAprWarning.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8'));
const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  showConfirm: vi.fn(),
  toast: vi.fn(),
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), upload: vi.fn() },
  normalize: vi.fn(),
  submit: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, usePathname: () => '/ads/edit', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/ui/Modal/Modal', async (importOriginal) => ({ ...(await importOriginal<object>()), showConfirm: mocks.showConfirm }));
vi.mock('@/lib/api/client', () => ({ api: mocks.api, ApiError: class extends Error {} }));
vi.mock('@/components/ui/Toast/ToastProvider', () => ({ useToast: () => ({ toast: mocks.toast }), ToastProvider: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/lib/images/normalize-client', () => ({ normalizeImages: (files: File[]) => mocks.normalize(files) }));

import { AdForm } from '../AdForm';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const baseValues = {
  title: 'Fahrradhelm Vintage S',
  description: 'Klassischer Helm.',
  category: '141',
  price: 50,
  price_type: 'FIXED',
  shipping_type: 'PICKUP',
  shipping_options: [],
  active: true,
  type: 'OFFER',
  republication_interval: 14,
  contact_name: 'Max',
  contact_zipcode: '10115',
  contact_location: 'Berlin - Mitte',
  auto_price_reduction: { enabled: true, strategy: 'FIXED', amount: 1, min_price: 40, delay_reposts: 2, delay_days: 3, on_update: false },
};

let root: Root;
let host: HTMLElement;

async function renderForm() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <AdForm isEdit adFile="ads/ad_helm/ad_helm.yaml" defaultValues={baseValues as never} onSubmit={mocks.submit} />
      </QueryClientProvider>,
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

const fieldByPlaceholder = (placeholder: string, index = 0) => {
  const el = host.querySelectorAll<HTMLInputElement>(`input[placeholder="${placeholder}"]`)[index];
  expect(el, `field ${placeholder} not rendered`).toBeTruthy();
  return el;
};

const clear = async (el: HTMLInputElement) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const submit = async () => {
  await act(async () => {
    host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};

const errorToasts = () => mocks.toast.mock.calls.filter(([kind]) => kind === 'error').map(([, message]) => String(message));

beforeEach(() => {
  Object.values(mocks.router).forEach((fn) => fn.mockReset());
  Object.values(mocks.api).forEach((fn) => fn.mockReset());
  mocks.api.post.mockResolvedValue({});
  // The PLZ picker keeps the stored location only when the lookup lists it.
  mocks.api.get.mockImplementation(async (url: string) => (url.startsWith('/api/system/locations') ? { locations: [{ name: 'Berlin - Mitte' }] } : url === '/api/data/quota/current' ? null : {}));
  mocks.toast.mockReset();
  mocks.submit.mockReset();
  mocks.submit.mockResolvedValue(undefined);
  mocks.showConfirm.mockReset();
  mocks.showConfirm.mockResolvedValue(false);
  mocks.normalize.mockImplementation(async (files: File[]) => ({ files, errors: [] }));
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => catalog })));
  // jsdom has no scrollIntoView; the form jumps to the first invalid field.
  Element.prototype.scrollIntoView = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('AdForm empty optional numbers', () => {
  it('saves a cleared republication interval as null', async () => {
    await renderForm();
    await clear(fieldByPlaceholder('z.B. 7'));
    await submit();
    expect(errorToasts()).toEqual([]);
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    expect(mocks.submit.mock.calls[0][0].republication_interval).toBeNull();
  });

  it('saves cleared delay fields as 0', async () => {
    await renderForm();
    await clear(fieldByPlaceholder('0', 0));
    await clear(fieldByPlaceholder('0', 1));
    await submit();
    expect(errorToasts()).toEqual([]);
    const apr = mocks.submit.mock.calls[0][0].auto_price_reduction;
    expect(apr.delay_reposts).toBe(0);
    expect(apr.delay_days).toBe(0);
  });

  it('rejects a cleared minimum price while the reduction is on, names it and jumps to it', async () => {
    await renderForm();
    const min = fieldByPlaceholder('z.B. 10');
    await clear(min);
    await submit();
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(errorToasts()).toEqual(['Mindestpreis ist erforderlich, wenn die Preisreduktion aktiv ist']);
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toContain(min);
  });

  it('saves when cleared reduction fields are hidden by switching the reduction off', async () => {
    await renderForm();
    await clear(fieldByPlaceholder('z.B. 5'));
    await clear(fieldByPlaceholder('z.B. 10'));
    const toggle = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'))
      .find((el) => el.closest('label')?.textContent?.includes('Preisreduktion aktiviert'));
    expect(toggle, 'reduction toggle not rendered').toBeTruthy();
    await act(async () => { toggle!.click(); });
    await submit();
    expect(errorToasts()).toEqual([]);
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    expect(mocks.submit.mock.calls[0][0].auto_price_reduction.enabled).toBe(false);
  });
});
