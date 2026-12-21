import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import type { Catalog } from '@/types/catalog';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;

// Complete, valid ads: the form only submits (and calls updateAd) when the schema accepts them.
const VALID = { type: 'OFFER', shipping_type: 'PICKUP', price_type: 'FIXED', price: 10, category: '161', republication_interval: 14, contact: { name: 'Test', zipcode: '10115', location: 'Berlin' } };
const ADS: Record<string, { title: string; description: string; images: string[]; id: number } & typeof VALID> = {
  'ads/a/ad.yaml': { ...VALID, title: 'Anzeige A mit langem Titel', description: 'Beschreibung von A', images: ['a1.jpg', 'a2.jpg'], id: 1 },
  'ads/b/ad.yaml': { ...VALID, title: 'Anzeige B mit langem Titel', description: 'Beschreibung von B', images: ['b1.jpg'], id: 2 },
};

const mocks = vi.hoisted(() => ({
  nav: { replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  showConfirm: vi.fn(),
  updateAd: vi.fn(),
  duplicateAd: vi.fn(),
  api: { get: vi.fn(), post: vi.fn(), delete: vi.fn(), upload: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => mocks.nav,
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/components/ui/Modal/Modal', async (importOriginal) => ({ ...(await importOriginal<object>()), showConfirm: mocks.showConfirm }));
vi.mock('@/components/ui/Toast/ToastProvider', () => ({ useToast: () => ({ toast: vi.fn() }), ToastProvider: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/lib/api/client', () => ({ api: mocks.api, ApiError: class extends Error {} }));
vi.mock('@/hooks/useAds', () => ({
  useAdByFile: (file: string) => ({ data: ADS[file], isLoading: false, isError: !ADS[file] }),
  useUpdateAdByFile: () => ({ mutateAsync: mocks.updateAd, isPending: false }),
  useDeleteAdByFile: () => ({ mutateAsync: vi.fn() }),
  useDuplicateAd: () => ({ mutateAsync: mocks.duplicateAd }),
}));
vi.mock('@/hooks/useJobs', () => ({ useAdIssue: () => ({ data: undefined }) }));
vi.mock('@/hooks/useAdFees', () => ({ useAdFees: () => ({ targets: [] }) }));
vi.mock('@/hooks/usePublishWithQuota', () => ({ usePublishWithQuota: () => vi.fn(), reportPublishOutcome: vi.fn() }));
vi.mock('@/lib/ads/confirmations', () => ({ confirmOutdatedRun: async () => true, confirmRemoveAds: async () => true }));
vi.mock('@/lib/api/queries/system', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useConfigDefaults: () => ({ data: { ad_defaults: {} }, isLoading: false }),
  useHealth: () => ({ data: { ai_configured: false }, isLoading: false }),
}));

import EditAdPage from '../edit/page';
import { takeLeaveSentinel, isLeaveSentinelOnTop } from '@/lib/navigation/leave-guard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let bump: () => void = () => {};

function Harness() {
  const [, setTick] = useState(0);
  bump = () => setTick((n) => n + 1);
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EditAdPage />
    </QueryClientProvider>
  );
}

const urlFor = (file: string) => `/ads/edit?file=${encodeURIComponent(file)}`;
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const field = (name: string) => host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!;
const galleryNames = () => Array.from(host.querySelectorAll('img[alt]')).map((i) => i.getAttribute('alt'));

async function typeInto(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  await act(async () => { el.dispatchEvent(new Event('input', { bubbles: true })); });
}

beforeEach(async () => {
  Object.values(mocks.nav).forEach((fn) => fn.mockReset());
  Object.values(mocks.api).forEach((fn) => fn.mockReset());
  mocks.api.post.mockResolvedValue({});
  mocks.showConfirm.mockReset();
  mocks.showConfirm.mockResolvedValue(true);
  mocks.updateAd.mockReset();
  mocks.updateAd.mockResolvedValue({});
  mocks.duplicateAd.mockReset();
  mocks.duplicateAd.mockResolvedValue({ file: 'ads/b/ad.yaml' });
  mocks.api.get.mockImplementation(async (url: string) => {
    if (url.startsWith('/api/system/locations')) return { locations: [{ name: 'Berlin' }] };
    if (url === '/api/data/quota/current') return null;
    if (!url.startsWith('/api/images/list')) return {};
    const file = decodeURIComponent(new URL(url, 'http://x').searchParams.get('file') ?? '');
    return { images: ADS[file]?.images ?? [] };
  });
  // The router mock does what Next does: change the history entry, then the page re-renders with the new location
  mocks.nav.replace.mockImplementation((url: string) => { window.history.replaceState(null, '', url); bump(); });
  mocks.nav.push.mockImplementation((url: string) => { window.history.pushState(null, '', url); bump(); });
  takeLeaveSentinel();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => catalog })));
  window.history.replaceState(null, '', urlFor('ads/a/ad.yaml'));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(<Harness />); });
  await settle();
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
});

describe('edit A → edit B on the same /ads/edit page', () => {
  it('B shows B\'s values and photos, not A\'s, and saving writes B', async () => {
    expect(field('title').value).toBe(ADS['ads/a/ad.yaml'].title);
    expect(galleryNames()).toEqual(['a1.jpg', 'a2.jpg']);

    await act(async () => {
      window.history.pushState(null, '', urlFor('ads/b/ad.yaml'));
      bump();
    });
    await settle();

    expect(field('title').value).toBe(ADS['ads/b/ad.yaml'].title);
    expect(field('description').value).toBe(ADS['ads/b/ad.yaml'].description);
    expect(galleryNames()).toEqual(['b1.jpg']);

    await act(async () => { host.querySelector<HTMLFormElement>('form')!.requestSubmit(); });
    await settle();
    // A real save happened (the demo ad is valid) and it writes B's content under B's file, never A's.
    expect(mocks.updateAd).toHaveBeenCalledTimes(1);
    const call = mocks.updateAd.mock.calls[0][0];
    expect(call.filename).toBe('ads/b/ad.yaml');
    expect(call.data.title).toBe(ADS['ads/b/ad.yaml'].title);
    expect(call.data.description).toBe(ADS['ads/b/ad.yaml'].description);
    expect(call.data.images).toEqual(['b1.jpg']);
  });

  it('dirty A → „Duplizieren“ → „Verwerfen“ → the copy: one history entry, no ghost, no sentinel left', async () => {
    const lenClean = window.history.length;
    await typeInto(field('title'), 'Geänderter Titel von A');
    await settle();
    expect(window.history.length).toBe(lenClean + 1); // the guard's entry
    expect(isLeaveSentinelOnTop()).toBe(true);
    const pushState = vi.spyOn(window.history, 'pushState');

    // „Duplizieren“ sits in the dock's ⋯ menu (portaled to body)
    await act(async () => { host.querySelector<HTMLButtonElement>('button[title="Weitere Aktionen"]')!.click(); });
    await act(async () => {
      [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Duplizieren')!.click();
    });
    await settle();
    await settle();

    expect(mocks.showConfirm).toHaveBeenCalledTimes(1);
    expect(window.location.search).toContain(encodeURIComponent('ads/b/ad.yaml'));
    expect(field('title').value).toBe(ADS['ads/b/ad.yaml'].title);
    // the guard's entry became the copy's entry: A, copy
    expect(window.history.length).toBe(lenClean + 1);
    expect(pushState).not.toHaveBeenCalled();
    expect(isLeaveSentinelOnTop()).toBe(false);
    pushState.mockRestore();
  });
});
