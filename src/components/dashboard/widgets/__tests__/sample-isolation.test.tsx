import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// The real useData runs against a cache seeded with answers that are empty; a request would be a bug of its own.
const get = vi.hoisted(() => vi.fn(async () => { throw new Error('no request expected'); }));
vi.mock('@/lib/api/client', () => ({ api: { get } }));
vi.mock('@/hooks/useJobs', () => ({ JOBS_MAX: 100, useJobs: () => ({ data: undefined }) }));
// Hooks that read from the query client themselves are stood in for with empty answers; none of them may receive a sample.
vi.mock('@/hooks/useMessages', () => ({
  useResponderStatus: () => ({ data: undefined }),
  useBuyerActivity: () => ({ data: { state: 'ok', receivedDates: [], total: 0, capped: false, fetchedAt: '' }, isLoading: false, isError: false }),
  useKaProfile: () => ({ data: { badges: [], fetchedAt: '' }, isLoading: false, isError: false }),
}));
vi.mock('@/hooks/useSchedules', () => ({ useSchedules: () => ({ data: undefined }) }));
vi.mock('@/hooks/useQuota', () => ({ useQuota: () => ({ view: null, catalog: null, loading: false, queryLoading: false, queryError: false }) }));
vi.mock('@/hooks/useCategories', () => ({ useCategoryName: () => (id: string | null | undefined) => id ?? '', unknownCategoryTitle: () => undefined }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

import { countedAds } from '@/lib/dashboard/counted-ads';
import { weekPlan } from '@/lib/dashboard/week-plan';
import { WIDGETS } from '../registry';
import type { DashboardData } from '../types';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const EMPTY: DashboardData = { ads: [], stats: undefined, counted: countedAds([]), plan: weekPlan([], undefined, new Date()), adNames: {} };
const SEEDED = [
  [['data', 'ad-stats', 'current', undefined], { last_updated: null, ads: {} }],
  [['data', 'ad-stats', 'totals', undefined], []],
  [['data', 'ad-stats', 'chains', undefined], []],
  [['data', 'ad-stats', 'daily', undefined], { start: '2026-11-17', views: [], watchlist: [], replies: [], totalViews: 0, totalWatchlist: 0, totalReplies: 0, recorded: [], mergedFrom: [] }],
  [['data', 'price-suggestions', 'latest', undefined], {}],
  [['data', 'messages-counts', 'current', undefined], null],
  [['data', 'reputation', 'series', { range: '30d' }], null],
  [['data', 'reputation', 'series', { range: '90d' }], null],
  [['data', 'jobs', 'summary', undefined], { durations: [], perDay: [], start: '2026-11-17' }],
] as const;
/** Titles and names that only the sample account carries. */
const SAMPLE_ONLY = ['Sofa Dreisitzer grau', 'PlayStation 5 Digital', 'Gitarre Akustik Anfänger'];

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('sample data stays out of the data layer', () => {
  it('leaves the query cache as it was seeded after every card drew its sample', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    for (const [key, value] of SEEDED) client.setQueryData([...key], value);
    const before = JSON.stringify(client.getQueryCache().getAll().map((q) => [q.queryKey, q.state.data]));

    let drawn = '';
    // Every family: its first look at every size
    for (const widget of WIDGETS.filter((w) => w.id === w.family)) {
      for (const size of widget.sizes) {
        await act(async () => {
          root.render(<QueryClientProvider client={client}><widget.Component data={EMPTY} size={size} /></QueryClientProvider>);
        });
        // The sample is on screen ...
        expect(host.textContent, `${widget.id} at ${size}`).toContain('Beispiel');
        drawn += host.textContent;
      }
    }
    for (const title of SAMPLE_ONLY.slice(0, 2)) expect(drawn).toContain(title);

    // ... but no query holds it, none was added, none was asked for
    const queries = client.getQueryCache().getAll();
    expect(JSON.stringify(queries.map((q) => [q.queryKey, q.state.data]))).toBe(before);
    for (const title of SAMPLE_ONLY) expect(JSON.stringify(queries.map((q) => q.state.data))).not.toContain(title);
    expect(get).not.toHaveBeenCalled();
  });
});
