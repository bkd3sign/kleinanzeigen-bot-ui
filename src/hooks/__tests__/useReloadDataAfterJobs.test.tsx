import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get } }));

import { useReloadDataAfterJobs } from '../useReloadDataAfterJobs';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let client: QueryClient;

function Probe() {
  useReloadDataAfterJobs();
  return null;
}

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const jobs = (...status: string[]) => ({ jobs: status.map((s, i) => ({ job_id: `j${i}`, status: s })), total: status.length });

beforeEach(async () => {
  vi.useFakeTimers();
  get.mockReset();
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

const mount = async () => {
  await act(async () => { root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>); });
  await advance(1);
};

describe('useReloadDataAfterJobs', () => {
  it('reloads the data views when the last active run has ended, and not before', async () => {
    get.mockResolvedValueOnce(jobs('running')).mockResolvedValueOnce(jobs('running')).mockResolvedValue(jobs('completed'));
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    await mount();
    await advance(3100);
    expect(invalidated).not.toHaveBeenCalled();
    await advance(3100);
    expect(invalidated).toHaveBeenCalledWith({ queryKey: ['data'] });
  });

  it('does nothing while no run was ever active', async () => {
    get.mockResolvedValue(jobs('completed'));
    const invalidated = vi.spyOn(client, 'invalidateQueries');
    await mount();
    await advance(15_100);
    expect(invalidated).not.toHaveBeenCalled();
  });
});
