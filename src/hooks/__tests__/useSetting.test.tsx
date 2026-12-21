import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const { get, patch, toast } = vi.hoisted(() => ({ get: vi.fn(), patch: vi.fn(), toast: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get, patch } }));
vi.mock('@/components/ui', () => ({ useToast: () => ({ toast }) }));

import { useSetting } from '../useSetting';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const answer = (revision = 0) => ({
  settings: {
    'adList.sort': { value: { key: 'title', dir: 'asc' }, revision: 0, revisioned: false },
    'test.layout': { value: ['a'], revision, revisioned: true },
  },
});

let root: Root;
let client: QueryClient;
let sort: ReturnType<typeof useSetting<{ key: string; dir: string } | null>>;
let layout: ReturnType<typeof useSetting<string[]>>;
function Probe() {
  sort = useSetting('adList.sort');
  layout = useSetting('test.layout');
  return null;
}
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const mount = async () => {
  await act(async () => { root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>); });
  await flush();
};

beforeEach(() => {
  get.mockReset().mockResolvedValue(answer());
  patch.mockReset();
  toast.mockReset();
  client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  root = createRoot(document.createElement('div'));
});
afterEach(async () => { await act(async () => { root.unmount(); }); });

describe('useSetting', () => {
  it('is undefined until the answer arrived, then holds the stored value', async () => {
    const pending = Promise.withResolvers<unknown>();
    get.mockReturnValue(pending.promise);
    await mount();
    expect(sort[0]).toBeUndefined();
    await act(async () => { pending.resolve(answer()); });
    await flush();
    expect(sort[0]).toEqual({ key: 'title', dir: 'asc' });
  });

  it('a save before the first answer shows at once and the reload afterwards brings the rest', async () => {
    const pending = Promise.withResolvers<unknown>();
    // the server has the new value by the time of the reload
    get.mockReturnValueOnce(pending.promise).mockResolvedValue({
      settings: { ...answer().settings, 'adList.sort': { value: { key: 'price', dir: 'desc' }, revision: 0, revisioned: false } },
    });
    patch.mockResolvedValue({ value: null, revision: 0 });
    await mount();
    await act(async () => { void sort[1]({ key: 'price', dir: 'desc' }); });
    await flush();
    expect(sort[0]).toEqual({ key: 'price', dir: 'desc' });
    await act(async () => { pending.resolve({ settings: {} }); });
    await flush();
    await flush();
    expect(patch).toHaveBeenCalledOnce();
    expect(get.mock.calls.length).toBeGreaterThan(1);
  });

  it('shows a change at once and sends it without a revision for a plain key', async () => {
    patch.mockResolvedValue({ value: null, revision: 0 });
    await mount();
    await act(async () => { await sort[1]({ key: 'price', dir: 'desc' }); });
    await flush();
    expect(sort[0]).toEqual({ key: 'price', dir: 'desc' });
    expect(patch).toHaveBeenCalledWith('/api/settings', { key: 'adList.sort', value: { key: 'price', dir: 'desc' }, expectedRevision: undefined });
  });

  it('three rapid saves in one tab carry the revision forward and get no 409', async () => {
    let stored = 0;
    patch.mockImplementation(async (_url: string, body: { expectedRevision: number }) => {
      if (body.expectedRevision !== stored) throw Object.assign(new Error('stale'), { status: 409 });
      stored += 1;
      return { value: null, revision: stored };
    });
    await mount();
    await act(async () => { await Promise.all([layout[1](['b']), layout[1](['c']), layout[1](['d'])]); });
    expect(patch.mock.calls.map(([, body]) => body.expectedRevision)).toEqual([0, 1, 2]);
    await flush();
    expect(toast).not.toHaveBeenCalled();
    expect(layout[0]).toEqual(['d']);
  });

  it('a stale second device gets the hint text and the value the server has', async () => {
    patch.mockRejectedValue(Object.assign(new Error('Wurde auf einem anderen Gerät geändert'), { status: 409 }));
    await mount();
    get.mockResolvedValue({ settings: { ...answer(3).settings, 'test.layout': { value: ['other'], revision: 3, revisioned: true } } });
    await act(async () => { await layout[1](['mine']); });
    await flush();
    expect(toast).toHaveBeenCalledWith('error', 'Wurde auf einem anderen Gerät geändert');
    expect(layout[0]).toEqual(['other']);
  });

  it('any other failure shows the plain save error', async () => {
    patch.mockRejectedValue(new Error('boom'));
    await mount();
    await act(async () => { await sort[1](null); });
    expect(toast).toHaveBeenCalledWith('error', 'Einstellung konnte nicht gespeichert werden');
  });
});
