import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { installFakeShareCache, removeFakeShareCache } from '@/lib/pwa/__tests__/share-fakes';

const mocks = vi.hoisted(() => ({ toast: vi.fn(), normalizeImages: vi.fn() }));
vi.mock('@/components/ui', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/lib/images/normalize-client', () => ({ normalizeImages: mocks.normalizeImages }));

import { useSharedContent, useSharedSummary, type SharedContent } from '../useSharedContent';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let content: SharedContent;
let summary: ReturnType<typeof useSharedSummary>;

function Probe({ id, enabled = true }: { id: string | null; enabled?: boolean }) {
  content = useSharedContent(id, { enabled });
  summary = useSharedSummary(id);
  return null;
}

const render = (id: string | null, enabled = true) => act(async () => { root.render(<Probe id={id} enabled={enabled} />); });
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

beforeEach(() => {
  mocks.toast.mockReset();
  mocks.normalizeImages.mockReset();
  mocks.normalizeImages.mockImplementation(async (files: File[]) => ({ files: files.map((f) => new File([f], f.name.replace(/\.[^.]+$/, '.jpg'), { type: 'image/jpeg' })), errors: [] }));
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  removeFakeShareCache();
});

describe('useSharedContent', () => {
  it('returns files and text and deletes entries', async () => {
    const map = installFakeShareCache([
      { path: '/share-inbox/a1/0', body: 'A', type: 'image/heic', fileName: 'IMG_1.heic' },
      { path: '/share-inbox/a1/meta', json: { title: 'Fahrrad', text: 'Fast neu' } },
    ]);
    await render('a1');
    await settle();
    expect(content.loading).toBe(false);
    expect(content.files.map((f) => f.name)).toEqual(['IMG_1.jpg']);
    expect(content.title).toBe('Fahrrad');
    expect(content.text).toBe('Fast neu');
    expect(mocks.normalizeImages).toHaveBeenCalledTimes(1);
    expect(map.size).toBe(0);
  });

  it('empty when id unknown', async () => {
    installFakeShareCache([]);
    await render('nope');
    await settle();
    expect(content).toEqual({ files: [], title: '', text: '', loading: false });
  });

  it('is loading from the very first render of an enabled id (the page must not mount the form before)', async () => {
    installFakeShareCache([{ path: '/share-inbox/a1/0', body: 'A' }]);
    const seen: boolean[] = [];
    function Spy() {
      seen.push(useSharedContent('a1').loading);
      return null;
    }
    await act(async () => { root.render(<Spy />); });
    await settle();
    expect(seen[0]).toBe(true);
    expect(seen.at(-1)).toBe(false);
  });

  it('touches nothing while disabled or without an id', async () => {
    const map = installFakeShareCache([{ path: '/share-inbox/a1/0', body: 'A' }]);
    await render('a1', false);
    await settle();
    expect(content.loading).toBe(false);
    await render(null);
    await settle();
    expect(map.size).toBe(1);
    expect(mocks.normalizeImages).not.toHaveBeenCalled();
  });

  it('undecodable photos are reported in one toast, the rest is kept', async () => {
    installFakeShareCache([{ path: '/share-inbox/a1/0', body: 'A', fileName: 'kaputt.heic' }]);
    mocks.normalizeImages.mockResolvedValueOnce({ files: [], errors: ['kaputt.heic: Format HEIC kann dieses Gerät nicht umwandeln – bitte als JPG teilen'] });
    await render('a1');
    await settle();
    expect(mocks.toast).toHaveBeenCalledWith('error', expect.stringContaining('kaputt.heic'));
    expect(content.files).toEqual([]);
  });
});

describe('useSharedSummary', () => {
  it('counts photos and text and leaves the entries in place', async () => {
    const map = installFakeShareCache([
      { path: '/share-inbox/a1/0', body: 'A' },
      { path: '/share-inbox/a1/1', body: 'B' },
      { path: '/share-inbox/a1/meta', json: { text: 'hi' } },
    ]);
    await render('a1', false);
    await settle();
    expect(summary).toEqual({ count: 2, hasText: true, loading: false });
    expect(map.size).toBe(3);
  });
});
