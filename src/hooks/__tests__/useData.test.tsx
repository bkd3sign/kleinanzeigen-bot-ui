import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get } }));

import { REVISIONS_POLL_MS, useData, useDataRevisions } from '../useData';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let client: QueryClient;
let revisions: Record<string, string>;
let series: number;
let latest: { data?: unknown };

function Probe({ range }: { range?: '30d' | '90d' }) {
  useDataRevisions();
  latest = useData<number>('reputation', 'series', range ? { range } : undefined);
  return null;
}

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const mount = async (range?: '30d' | '90d') => {
  await act(async () => {
    root.render(<QueryClientProvider client={client}><Probe range={range} /></QueryClientProvider>);
  });
  await advance(1);
};
const seriesCalls = () => get.mock.calls.filter(([url]) => String(url).startsWith('/api/data/reputation/series')).length;

beforeEach(() => {
  vi.useFakeTimers();
  revisions = { reputation: 'r1', quota: 'q1' };
  series = 1;
  get.mockReset();
  get.mockImplementation(async (url: string) => (url === '/api/data/revisions' ? revisions : series));
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  vi.useRealTimers();
});

describe('useData', () => {
  it('asks the view with its range and shares one request per key', async () => {
    await mount('90d');
    expect(get).toHaveBeenCalledWith('/api/data/reputation/series?range=90d');
    expect(latest.data).toBe(1);
    expect(client.getQueryCache().find({ queryKey: ['data', 'reputation', 'series', { range: '90d' }] })).toBeDefined();
  });

  it('asks without a query string when there is no range', async () => {
    await mount();
    expect(get).toHaveBeenCalledWith('/api/data/reputation/series');
  });
});

describe('useDataRevisions first look', () => {
  it('reloads a view that was fetched before the first revisions answer, and not one fetched after it', async () => {
    client.setQueryData(['data', 'reputation', 'series', { range: '90d' }], 0);
    await advance(5000);
    await mount('90d');
    expect(seriesCalls()).toBe(1); // the stale cached answer was replaced once, not twice
    expect(latest.data).toBe(1);
  });
});

describe('useDataRevisions', () => {
  it('checks the revisions once a minute and reloads only the views of a dataset whose revision changed', async () => {
    await mount('90d');
    expect(get.mock.calls.filter(([u]) => u === '/api/data/revisions')).toHaveLength(1);
    expect(seriesCalls()).toBe(1);

    // Nothing written: the next check reloads nothing.
    await advance(REVISIONS_POLL_MS);
    expect(get.mock.calls.filter(([u]) => u === '/api/data/revisions')).toHaveLength(2);
    expect(seriesCalls()).toBe(1);

    // Another dataset changed: this view stays.
    revisions = { ...revisions, quota: 'q2' };
    await advance(REVISIONS_POLL_MS);
    await advance(1);
    expect(seriesCalls()).toBe(1);

    // Its own dataset changed: the view loads again and shows the new answer.
    revisions = { ...revisions, reputation: 'r2' };
    series = 2;
    await advance(REVISIONS_POLL_MS);
    await advance(1);
    expect(seriesCalls()).toBe(2);
    expect(latest.data).toBe(2);
  });

  it('also reloads a view that reads another dataset next to its own', async () => {
    revisions = { 'ad-stats': 'a1', 'price-suggestions': 'p1' };
    function StatsProbe() {
      useDataRevisions();
      latest = useData<number>('ad-stats', 'current');
      return null;
    }
    const currentCalls = () => get.mock.calls.filter(([url]) => url === '/api/data/ad-stats/current').length;
    await act(async () => { root.render(<QueryClientProvider client={client}><StatsProbe /></QueryClientProvider>); });
    await advance(1);
    expect(currentCalls()).toBe(1);

    revisions = { ...revisions, 'price-suggestions': 'p2' };
    series = 3;
    await advance(REVISIONS_POLL_MS);
    await advance(1);
    expect(currentCalls()).toBe(2);
    expect(latest.data).toBe(3);
  });

  it('does not poll faster than every 60 seconds', () => {
    expect(REVISIONS_POLL_MS).toBe(60_000);
  });
});
