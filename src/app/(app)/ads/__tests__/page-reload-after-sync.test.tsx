import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api/client', async (orig) => ({ ...(await orig<typeof import('@/lib/api/client')>()), api: { get, post: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), usePathname: () => '/ads', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/hooks/useAds', () => ({ useAds: () => ({ data: [{ title: 'A', file: 'a', active: true }], isLoading: false }) }));
vi.mock('@/hooks/useAiAvailable', () => ({ useAiAvailable: () => ({ isAiAvailable: false }) }));
vi.mock('@/hooks/useSetting', () => ({ useSetting: () => [null, vi.fn()] }));
vi.mock('@/components/ui', async (orig) => ({ ...(await orig<typeof import('@/components/ui')>()), useToast: () => ({ toast: vi.fn() }) }));
vi.mock('@/components/ads/AdGrid', () => ({ AdGrid: () => null }));
vi.mock('@/components/ads/AdTable', () => ({ AdTable: () => null, makeCompare: () => () => 0, makeIsMissing: () => () => false }));
vi.mock('@/components/ads/AdListToolbar', () => ({ AdListToolbar: () => null }));
vi.mock('@/components/ads/AdBulkActions', () => ({ AdBulkActions: () => null }));
vi.mock('@/components/ads/QuickAiCreate', () => ({ QuickAiCreate: () => null }));
vi.mock('@/components/ads/AppDraftsPanel', () => ({ AppDraftsPanel: () => null }));

import AdsPage from '../page';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const stats = (syncing: boolean) => ({ last_updated: null, ads: {}, syncing, sync_status: 'ok' });

let root: Root;
let host: HTMLElement;
let client: QueryClient;
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  get.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('ads page after a background sync', () => {
  it('reloads the ad list when the sync finishes, without the live-data line on the page', async () => {
    get.mockResolvedValueOnce(stats(true)).mockResolvedValue(stats(false));
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await act(async () => { root.render(<QueryClientProvider client={client}><AdsPage /></QueryClientProvider>); });
    await advance(1);
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['ads'] });
    await advance(3_100);  // the stats poll while syncing sees the end of the sync
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ads'] });
  });
});
