import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ appDrafts: [] as unknown[], offlineDrafts: [] as unknown[] }));

vi.mock('@/hooks/useTransitionRouter', () => ({ useTransitionRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('@/hooks/useCategories', () => ({ useCategoryName: () => (id: string) => `Kategorie ${id}` }));
vi.mock('@/hooks/useSaveData', () => ({ useSaveData: () => false }));
vi.mock('@/hooks/useAds', () => ({
  useAppDrafts: () => ({ data: { drafts: mocks.appDrafts } }),
  useOfflineDrafts: () => ({ data: { drafts: mocks.offlineDrafts } }),
  useDiscardAppDraft: () => ({ mutateAsync: vi.fn() }),
  useDeleteOfflineDraft: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('@/components/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/ui')>()),
  showConfirm: vi.fn(),
  useToast: () => ({ toast: vi.fn() }),
}));
vi.mock('@/lib/pwa/draft-store', () => ({ DRAFTS_CHANGED_EVENT: 'kb:drafts-changed', countDrafts: vi.fn().mockResolvedValue(0), uploadDraftsNow: vi.fn() }));
vi.mock('@/lib/ads/offline-draft-client', () => ({ prepareOfflineDraftTakeOver: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { post: vi.fn() } }));

import { AppDraftsPanel } from '../AppDraftsPanel';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('AppDraftsPanel touch targets', () => {
  it('every row action, App and offline rows alike, is a full touch target', async () => {
    mocks.appDrafts = [{ draft_id: '1', file: 'drafts/1/a.yaml.draft', title: 'Sofa', category: '99', price: 50, images: 1, first_image: 'a.jpg' }];
    mocks.offlineDrafts = [{ id: 'o1', createdAt: '2026-11-28T10:00:00.000Z', title: 'Fahrrad', price: 80, priceType: 'NEGOTIABLE', description: '', imageCount: 1, complete: true, images: ['i.jpg'] }];
    const client = new QueryClient();
    await act(async () => { root.render(<QueryClientProvider client={client}><AppDraftsPanel /></QueryClientProvider>); });
    await act(async () => { await Promise.resolve(); });
    const toggle = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Ansehen'))!;
    expect(toggle.classList.contains('touchTarget')).toBe(true);
    await act(async () => { toggle.click(); });

    const actions = [...host.querySelectorAll('li button')];
    expect(actions.map((b) => b.textContent)).toEqual(['Übernehmen', 'Verwerfen', 'Übernehmen', 'Löschen']);
    // Small buttons keep their size; the 44 px tap area comes from the hit-area class.
    for (const b of actions) expect(b.className).toContain('actionBtn');
  });
});
