import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Layout } from '@/lib/dashboard/widget-types';
import { catalogFamilies } from '@/lib/dashboard/seen-widgets';
import { DEFAULT_LAYOUT, WIDGET_META } from '@/lib/dashboard/widget-meta';

const { get, put, toast } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), toast: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get, put } }));
vi.mock('@/components/ui', () => ({ useToast: () => ({ toast }) }));

import { useDashboardEditor } from '../useDashboardEditor';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const STORED: Layout = [{ id: 'quota', size: 'm' }, { id: 'hero', size: 'l' }];
const MOVED: Layout = [{ id: 'hero', size: 'l' }, { id: 'quota', size: 'm' }];

let root: Root;
let client: QueryClient;
let seen: ReturnType<typeof useDashboardEditor>;
function Probe() { seen = useDashboardEditor(); return null; }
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

describe('useDashboardEditor', () => {
  it('keeps every change in the draft and stores it with „Fertig“ in one save', async () => {
    put.mockImplementation((_url: string, body: { layout: Layout }) => Promise.resolve(body));
    await mount();
    await act(async () => { seen.start(); });
    await act(async () => { seen.change([{ id: 'hero', size: 'l' }]); });
    await act(async () => { seen.change(MOVED); });
    expect(seen.layout).toEqual(MOVED);
    expect(seen.dirty).toBe(true);
    expect(put).not.toHaveBeenCalled();

    await act(async () => { seen.finish(); });
    await flush();
    expect(put).toHaveBeenCalledExactlyOnceWith('/api/dashboard/layout', { layout: MOVED });
    expect(seen.editing).toBe(false);
    expect(seen.dirty).toBe(false);
    expect(seen.layout).toEqual(MOVED);
  });

  it('„Fertig“ without a change leaves edit mode without a request', async () => {
    await mount();
    await act(async () => { seen.start(); });
    expect(seen.dirty).toBe(false);
    await act(async () => { seen.finish(); });
    expect(seen.editing).toBe(false);
    expect(put).not.toHaveBeenCalled();
  });

  it('a failed save keeps edit mode open with the draft', async () => {
    put.mockRejectedValue(new Error('500'));
    await mount();
    await act(async () => { seen.start(); });
    await act(async () => { seen.change(MOVED); });
    await act(async () => { seen.finish(); });
    await flush();
    await flush();
    expect(toast).toHaveBeenCalledWith('error', 'Anordnung konnte nicht gespeichert werden');
    expect(seen.editing).toBe(true);
    expect(seen.layout).toEqual(MOVED);
    expect(seen.dirty).toBe(true);
  });

  it('a change made while the save is on its way keeps edit mode open with it', async () => {
    let answer: (value: { layout: Layout }) => void = () => {};
    put.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await mount();
    await act(async () => { seen.start(); });
    await act(async () => { seen.change(MOVED); });
    await act(async () => { seen.finish(); });
    const later: Layout = [{ id: 'hero', size: 's' }];
    await act(async () => { seen.change(later); });
    await act(async () => { answer({ layout: MOVED }); });
    await flush();
    expect(seen.editing).toBe(true);
    expect(seen.layout).toEqual(later);
  });

  it('„Zurücksetzen“ shows the standard arrangement at once and stores it in one save', async () => {
    put.mockImplementation((_url: string, body: { layout: Layout }) => Promise.resolve(body));
    await mount();
    await act(async () => { seen.start(); });
    await act(async () => { seen.change(MOVED); });
    await act(async () => { seen.resetToDefault(); });
    // The draft switches to the standard arrangement before the server answers
    expect(seen.layout).toEqual(DEFAULT_LAYOUT);
    expect(put).toHaveBeenCalledExactlyOnceWith('/api/dashboard/layout', { layout: DEFAULT_LAYOUT });
    await flush();
    expect(seen.editing).toBe(false);
    expect(seen.layout).toEqual(DEFAULT_LAYOUT);
  });

  it('a failed reset keeps edit mode open with the standard arrangement', async () => {
    put.mockRejectedValue(new Error('500'));
    await mount();
    await act(async () => { seen.start(); });
    await act(async () => { seen.change(MOVED); });
    await act(async () => { seen.resetToDefault(); });
    await flush();
    await flush();
    expect(toast).toHaveBeenCalledWith('error', 'Anordnung konnte nicht gespeichert werden');
    expect(seen.editing).toBe(true);
    expect(seen.layout).toEqual(DEFAULT_LAYOUT);
  });

  describe('widgets the user has not seen yet', () => {
    const ALL = catalogFamilies(WIDGET_META);
    const missing = ALL[ALL.length - 1];
    beforeEach(() => get.mockResolvedValue({ layout: STORED, seen_widgets: ALL.slice(0, -1) }));

    it('lists the unseen families', async () => {
      await mount();
      expect(seen.unseen).toEqual([missing]);
    });

    it('„Fertig“ stores the layout and the seen list in one save', async () => {
      put.mockImplementation((_url: string, body: { layout: Layout; seen_widgets: string[] }) => Promise.resolve(body));
      await mount();
      await act(async () => { seen.start(); });
      await act(async () => { seen.change(MOVED); });
      await act(async () => { seen.finish(); });
      await flush();
      expect(put).toHaveBeenCalledExactlyOnceWith('/api/dashboard/layout', { layout: MOVED, seen_widgets: ALL });
      expect(seen.unseen).toEqual([]);
    });

    it('„Fertig“ with an unchanged layout still stores the seen list', async () => {
      put.mockImplementation((_url: string, body: { layout: Layout; seen_widgets: string[] }) => Promise.resolve(body));
      await mount();
      await act(async () => { seen.start(); });
      expect(seen.dirty).toBe(false);
      await act(async () => { seen.finish(); });
      await flush();
      expect(put).toHaveBeenCalledExactlyOnceWith('/api/dashboard/layout', { layout: STORED, seen_widgets: ALL });
      expect(seen.editing).toBe(false);
      expect(seen.unseen).toEqual([]);
    });

    it('a failed save keeps edit mode open and the families unseen', async () => {
      put.mockRejectedValue(new Error('500'));
      await mount();
      await act(async () => { seen.start(); });
      await act(async () => { seen.finish(); });
      await flush();
      await flush();
      expect(seen.editing).toBe(true);
      expect(seen.unseen).toEqual([missing]);
    });
  });
});
