// AdForm-level test of the APR min_price warning wiring: the lifted reset-modal state
// (shared between the APR warning box and the Bot-Informationen section) is the fragile
// seam. Changing the min field must render the jump warning, and its reset link must
// open the counter-reset modal. Harness follows AdFormLeaveGuard.test.tsx.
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
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, usePathname: () => '/ads/edit', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/ui/Modal/Modal', async (importOriginal) => ({ ...(await importOriginal<object>()), showConfirm: mocks.showConfirm }));
vi.mock('@/lib/api/client', () => ({ api: mocks.api, ApiError: class extends Error {} }));
vi.mock('@/components/ui/Toast/ToastProvider', () => ({ useToast: () => ({ toast: mocks.toast }), ToastProvider: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/lib/images/normalize-client', () => ({ normalizeImages: (files: File[]) => mocks.normalize(files) }));

import { AdForm } from '../AdForm';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Deterministic fixture: 50 EUR base, FIXED 1 EUR steps, min 40, 12 counted reductions,
// 2 of them blocked at the floor -> lowering min to 35 warns "springt ... auf 37 EUR".
const BOT_INFO = {
  id: 5210999901,
  repost_count: 14,
  price_reduction_count: 12,
  min_price: 40,
  strategy: 'FIXED',
  amount: 1,
};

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
  auto_price_reduction: {
    enabled: true,
    strategy: 'FIXED',
    amount: 1,
    min_price: 40,
    delay_reposts: 0,
    delay_days: 0,
    on_update: false,
  },
};

let root: Root;
let host: HTMLElement;

async function renderForm() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <AdForm
          isEdit
          adFile="ads/ad_fahrradhelm/ad_fahrradhelm.yaml"
          botInfo={BOT_INFO as never}
          defaultValues={baseValues as never}
          onSubmit={async () => {}}
        />
      </QueryClientProvider>,
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

const setMin = async (value: string) => {
  const el = host.querySelector<HTMLInputElement>('input[placeholder="z.B. 10"]');
  expect(el, 'min_price field not rendered').toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(el!, value);
    el!.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

beforeEach(async () => {
  Object.values(mocks.router).forEach((fn) => fn.mockReset());
  Object.values(mocks.api).forEach((fn) => fn.mockReset());
  mocks.api.get.mockImplementation(async (url: string) => (url === '/api/data/quota/current' ? null : {}));
  mocks.api.delete.mockResolvedValue({});
  mocks.api.post.mockResolvedValue({});
  mocks.showConfirm.mockReset();
  mocks.showConfirm.mockResolvedValue(false);
  mocks.normalize.mockImplementation(async (files: File[]) => ({ files, errors: [] }));
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => catalog })));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('AdForm APR min_price warning wiring', () => {
  it('warns about the jump when the min_price is lowered below the floor', async () => {
    await renderForm();
    await setMin('35');
    expect(host.textContent).toContain('Preis springt beim nächsten Repost direkt auf 37 €');
    expect(host.textContent).toContain('2 Reduktionen waren blockiert');
  });

  it('does not warn while the min_price is unchanged', async () => {
    await renderForm();
    expect(host.textContent).not.toContain('springt beim nächsten Repost');
  });

  it('opens the counter-reset modal from the warning box reset link', async () => {
    await renderForm();
    await setMin('35');
    const link = (Array.from(host.querySelectorAll('button, a')) as HTMLElement[]).find((b) => b.textContent?.trim() === 'Zähler zurücksetzen');
    expect(link, 'reset link not rendered').toBeTruthy();
    await act(async () => { (link as HTMLElement).click(); });
    expect(document.body.textContent).toContain('Gilt ab dem nächsten Repost');
  });
});
