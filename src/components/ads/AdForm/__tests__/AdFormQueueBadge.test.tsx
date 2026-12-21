import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync } from 'node:fs';
import type { Catalog } from '@/types/catalog';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const mocks = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() },
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), upload: vi.fn() },
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, usePathname: () => '/ads/edit', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/api/client', () => ({ api: mocks.api, ApiError: class extends Error {} }));
vi.mock('@/components/ui/Toast/ToastProvider', () => ({ useToast: () => ({ toast: vi.fn() }), ToastProvider: ({ children }: { children: React.ReactNode }) => children }));

import { AdForm } from '../AdForm';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

async function renderForm(props: Partial<React.ComponentProps<typeof AdForm>>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <AdForm onSubmit={async () => {}} isEdit adFile="ads/ad_a.yaml" {...props} />
      </QueryClientProvider>,
    );
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
}

beforeEach(() => {
  Object.values(mocks.api).forEach((fn) => fn.mockReset());
  mocks.api.get.mockImplementation(async (url: string) => (url === '/api/publish-queue' ? { waiting: 1, entries: [{ file: 'ads/ad_a.yaml' }] } : url === '/api/data/quota/current' ? null : {}));
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => catalog })));
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
});

describe('AdForm queue badge', () => {
  it('shows Wartet in the editor header while the file waits', async () => {
    await renderForm({ showQueueBadge: true });
    expect(host.textContent).toContain('Wartet');
  });

  it('does not show it, and never asks for the queue, in a form that is not the ad editor (templates, new ad)', async () => {
    await renderForm({});
    expect(host.textContent).not.toContain('Wartet');
    expect(mocks.api.get).not.toHaveBeenCalledWith('/api/publish-queue');
  });
});
