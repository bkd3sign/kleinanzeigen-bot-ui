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
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), upload: vi.fn() },
}));

vi.mock('next/navigation', () => ({ useRouter: () => mocks.router, usePathname: () => '/ads/new', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/ui/Toast/ToastProvider', () => ({ useToast: () => ({ toast: mocks.toast }), ToastProvider: ({ children }: { children: React.ReactNode }) => children }));

import { AdForm } from '../AdForm';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
const scrollIntoView = vi.fn();

beforeEach(async () => {
  Object.values(mocks.api).forEach((fn) => fn.mockReset());
  mocks.api.get.mockResolvedValue({});
  mocks.api.post.mockResolvedValue({});
  mocks.toast.mockReset();
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView;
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

describe('AdForm scroll to the first invalid field', () => {
  it('opens the folded section holding the field, then scrolls to and focuses it', async () => {
    const field = host.querySelector<HTMLElement>('[name="title"]')!;
    const header = Array.from(host.querySelectorAll<HTMLButtonElement>('button[aria-controls]'))
      .find((b) => document.getElementById(b.getAttribute('aria-controls')!)?.contains(field))!;
    expect(header.nextElementSibling?.contains(field)).toBe(true);

    await act(async () => { header.click(); });
    expect(header.getAttribute('aria-expanded')).toBe('false');
    expect(field.closest('[inert]')).not.toBeNull();

    // Submit event dispatched directly: jsdom's click on a submit button stops at `required` fields before React sees it
    const form = host.querySelector('form')!;
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 100)); });
    expect(header.getAttribute('aria-expanded')).toBe('true');
    expect(field.closest('[inert]')).toBeNull();
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
    expect(scrollIntoView.mock.instances[0]).toBe(field);
    expect(document.activeElement).toBe(field);
  });
});
