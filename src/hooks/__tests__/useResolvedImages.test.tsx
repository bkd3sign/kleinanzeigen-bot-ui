import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const mocks = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { get: mocks.get } }));

import { useResolvedImages } from '../useResolvedImages';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let latest: string[] | null;

const AD = { images: ['*.jpg'] };

function Probe({ file, ad }: { file: string; ad: { images?: string[] } | null }) {
  latest = useResolvedImages(file, ad);
  return null;
}

const render = (file: string, ad: { images?: string[] } | null = AD) => act(async () => { root.render(<Probe file={file} ad={ad} />); });

beforeEach(() => {
  mocks.get.mockReset();
  host = document.createElement('div');
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
});

describe('useResolvedImages', () => {
  it('resolves the list of the current ad file', async () => {
    mocks.get.mockResolvedValue({ images: ['a.jpg', 'b.jpg'] });
    await render('ads/a/ad.yaml');
    expect(mocks.get).toHaveBeenCalledWith('/api/images/list?file=ads%2Fa%2Fad.yaml');
    expect(latest).toEqual(['a.jpg', 'b.jpg']);
  });

  it('is null until an ad is there, and falls back to the ad\'s own list when the call fails', async () => {
    await render('ads/a/ad.yaml', null);
    expect(latest).toBeNull();
    expect(mocks.get).not.toHaveBeenCalled();
    mocks.get.mockRejectedValue(new Error('offline'));
    await render('ads/a/ad.yaml', AD);
    expect(latest).toEqual(['*.jpg']);
  });

  it('a late answer for the previous ad never replaces the current one (no endless loader)', async () => {
    const answers = new Map<string, (value: { images: string[] }) => void>();
    mocks.get.mockImplementation((url: string) => new Promise((resolve) => { answers.set(url, resolve); }));
    await render('ads/a/ad.yaml');
    await render('ads/b/ad.yaml');
    // B answers first, A's answer arrives afterwards.
    await act(async () => { answers.get('/api/images/list?file=ads%2Fb%2Fad.yaml')!({ images: ['b.jpg'] }); });
    await act(async () => { answers.get('/api/images/list?file=ads%2Fa%2Fad.yaml')!({ images: ['a.jpg'] }); });
    expect(latest).toEqual(['b.jpg']);
  });
});
