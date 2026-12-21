import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DEFAULT_LAYOUT } from '@/lib/dashboard/widget-meta';
import type { Layout } from '@/lib/dashboard/widget-types';

const { get, put, toast } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), toast: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get, put } }));
vi.mock('@/components/ui', () => ({ useToast: () => ({ toast }) }));

import { useDashboardLayout } from '../useDashboardLayout';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const STORED: Layout = [{ id: 'quota', size: 'm' }, { id: 'hero', size: 'l' }];

let root: Root;
let client: QueryClient;
let seen: ReturnType<typeof useDashboardLayout>;
function Probe() { seen = useDashboardLayout(); return null; }
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const mount = async () => {
  await act(async () => {
    root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
  });
  await flush();
};

beforeEach(() => {
  get.mockReset().mockResolvedValue({ layout: STORED });
  put.mockReset();
  toast.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  root = createRoot(document.createElement('div'));
});
afterEach(async () => { await act(async () => { root.unmount(); }); });

describe('useDashboardLayout', () => {
  it('loads the stored layout', async () => {
    await mount();
    expect(get).toHaveBeenCalledWith('/api/dashboard/layout');
    expect(seen.isLoading).toBe(false);
    expect(seen.layout).toEqual(STORED);
  });

  it('falls back to the default layout when loading fails and says so', async () => {
    get.mockReset().mockRejectedValue(new Error('offline'));
    await mount();
    expect(seen.isLoading).toBe(false);
    expect(seen.layout).toEqual(DEFAULT_LAYOUT);
    expect(seen.isError).toBe(true);
  });

  it('an earlier answer never undoes a newer save', async () => {
    const answers: Array<(value: { layout: Layout }) => void> = [];
    put.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    await mount();
    const first: Layout = [{ id: 'hero', size: 'l' }];
    const second: Layout = [{ id: 'hero', size: 's' }];
    await act(async () => { seen.save(first); });
    await act(async () => { seen.save(second); });
    await flush();
    expect(seen.layout).toEqual(second);
    await act(async () => { answers[0]({ layout: first }); });
    await flush();
    expect(seen.layout).toEqual(second);
    // The saves go out one after another, so the server stores the newer one last
    await flush();
    expect(put).toHaveBeenLastCalledWith('/api/dashboard/layout', { layout: second });
    await act(async () => { answers[1]({ layout: second }); });
    await flush();
    expect(seen.layout).toEqual(second);
  });

  it('updates optimistically before the server answers', async () => {
    let answer: (value: { layout: Layout }) => void = () => {};
    put.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await mount();
    const next: Layout = [{ id: 'hero', size: 'l' }];
    await act(async () => { seen.save(next); });
    await flush();
    expect(put).toHaveBeenCalledWith('/api/dashboard/layout', { layout: next });
    expect(seen.layout).toEqual(next);
    await act(async () => { answer({ layout: next }); });
    await flush();
    expect(seen.layout).toEqual(next);
  });

  it('takes the layout the server stored', async () => {
    put.mockResolvedValue({ layout: [{ id: 'hero', size: 'm' }] });
    await mount();
    await act(async () => { seen.save([{ id: 'hero', size: 'm' }, { id: 'gone', size: 's' }]); });
    await flush();
    expect(seen.layout).toEqual([{ id: 'hero', size: 'm' }]);
  });

  it('restores the previous layout and shows a toast when saving fails', async () => {
    put.mockRejectedValue(new Error('500'));
    await mount();
    await act(async () => { seen.save([{ id: 'hero', size: 'l' }]); });
    await flush();
    expect(seen.layout).toEqual(STORED);
    expect(toast).toHaveBeenCalledWith('error', 'Anordnung konnte nicht gespeichert werden');
  });

  it('a failed save without a loaded layout reloads it instead of keeping the change', async () => {
    get.mockReset().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ layout: STORED });
    put.mockRejectedValue(new Error('500'));
    await mount();
    await act(async () => { seen.save([{ id: 'hero', size: 'l' }]); });
    await flush();
    await flush();
    expect(seen.layout).toEqual(STORED);
  });

  it('after two failed saves it reloads the stored layout instead of showing the state of the first', async () => {
    put.mockRejectedValue(new Error('500'));
    await mount();
    await act(async () => {
      seen.save([{ id: 'hero', size: 'l' }]);
      seen.save([{ id: 'hero', size: 's' }]);
    });
    await flush();
    await flush();
    await flush();
    expect(get).toHaveBeenCalledTimes(2);
    expect(seen.layout).toEqual(STORED);
  });

  it('three rapid saves in one tab each carry the revision of the one before and get no 409', async () => {
    get.mockReset().mockResolvedValue({ layout: STORED, revision: 4 });
    let stored = 4;
    put.mockImplementation(async (_url: string, body: { layout: Layout; expectedRevision: number }) => {
      if (body.expectedRevision !== stored) throw Object.assign(new Error('stale'), { status: 409 });
      stored += 1;
      return { layout: body.layout, revision: stored };
    });
    await mount();
    await act(async () => {
      seen.save([{ id: 'hero', size: 's' }]);
      seen.save([{ id: 'hero', size: 'm' }]);
      seen.save([{ id: 'hero', size: 'l' }]);
    });
    await flush();
    await flush();
    await flush();
    expect(put.mock.calls.map(([, body]) => body.expectedRevision)).toEqual([4, 5, 6]);
    expect(toast).not.toHaveBeenCalled();
    expect(seen.layout).toEqual([{ id: 'hero', size: 'l' }]);
  });

  it('a save from a stale second device shows the hint text and reloads what the other device stored', async () => {
    get.mockReset().mockResolvedValueOnce({ layout: STORED, revision: 1 }).mockResolvedValue({ layout: [{ id: 'status', size: 's' }], revision: 2 });
    put.mockRejectedValue(Object.assign(new Error('Wurde auf einem anderen Gerät geändert'), { status: 409 }));
    await mount();
    await act(async () => { seen.save([{ id: 'hero', size: 'l' }]); });
    await flush();
    await flush();
    expect(put.mock.calls[0][1].expectedRevision).toBe(1);
    expect(toast).toHaveBeenCalledWith('error', 'Wurde auf einem anderen Gerät geändert');
    expect(seen.layout).toEqual([{ id: 'status', size: 's' }]);
  });

  it('skips the request when the layout does not change', async () => {
    await mount();
    await act(async () => { seen.save(STORED.map((item) => ({ ...item }))); });
    await flush();
    expect(put).not.toHaveBeenCalled();
    await act(async () => { seen.save([{ id: 'hero', size: 's' }]); });
    await flush();
    expect(put).toHaveBeenCalledOnce();
  });
});
