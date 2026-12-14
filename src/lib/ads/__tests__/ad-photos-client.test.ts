import { describe, it, expect, vi, afterEach } from 'vitest';
import { MAX_AI_IMAGES } from '@/lib/images/formats';
import { loadAdPhotosForAi } from '../ad-photos-client';

afterEach(() => vi.restoreAllMocks());

const names = (n: number) => Array.from({ length: n }, (_, i) => `p${i}.jpg`);
// The resize helper needs a browser canvas; the stub turns each file into a data URL of its name.
const resize = vi.fn(async (files: File[]) => ({ images: files.map((f) => `data:image/jpeg;base64,${f.name}`), failed: [] as string[] }));
// String body only: jsdom's Blob has no stream(), which Node's Response.blob() calls.
const okRes = () => new Response('x');

describe('loadAdPhotosForAi', () => {
  it('loads the photos from the image route, main photo first, and resizes them', async () => {
    const get = vi.fn(async () => okRes());
    const result = await loadAdPhotosForAi('ads/a b/ad.yaml', ['main.jpg', 'ü.png'], get, resize);
    expect(get.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      '/api/images/file?file=ads%2Fa%20b%2Fad.yaml&name=main.jpg',
      '/api/images/file?file=ads%2Fa%20b%2Fad.yaml&name=%C3%BC.png',
    ]);
    expect(result).toEqual(['data:image/jpeg;base64,main.jpg', 'data:image/jpeg;base64,ü.png']);
  });

  it('uses at most MAX_AI_IMAGES photos', async () => {
    const get = vi.fn(async () => okRes());
    const result = await loadAdPhotosForAi('ads/a/ad.yaml', names(MAX_AI_IMAGES + 4), get, resize);
    expect(get).toHaveBeenCalledTimes(MAX_AI_IMAGES);
    expect(result).toHaveLength(MAX_AI_IMAGES);
  });

  it('skips a photo that fails to load and logs once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const get = vi.fn(async (url: string) => (url.includes('p1.jpg') ? new Response('', { status: 404 }) : okRes()));
    const result = await loadAdPhotosForAi('ads/a/ad.yaml', names(3), get, resize);
    expect(result).toEqual(['data:image/jpeg;base64,p0.jpg', 'data:image/jpeg;base64,p2.jpg']);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('a photo the resizer cannot decode is skipped and logged once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const get = vi.fn(async () => okRes());
    const result = await loadAdPhotosForAi('ads/a/ad.yaml', names(2), get, async (files) => ({ images: ['ok'], failed: [files[1].name] }));
    expect(result).toEqual(['ok']);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('returns nothing without a saved ad or names', async () => {
    const get = vi.fn();
    expect(await loadAdPhotosForAi(undefined, names(2), get, resize)).toEqual([]);
    expect(await loadAdPhotosForAi('ads/a/ad.yaml', [], get, resize)).toEqual([]);
    expect(get).not.toHaveBeenCalled();
  });
});

describe('loadAdPhotosForAi file type', () => {
  it('keeps the image type, so a resize fallback to the raw file stays a data:image URL', async () => {
    const types: string[] = [];
    const get = async () => new Response('x', { headers: { 'content-type': 'image/png' } });
    await loadAdPhotosForAi('ads/a/ad.yaml', ['a.png'], get, async (files) => {
      types.push(files[0].type);
      return { images: [], failed: [] };
    });
    expect(types).toEqual(['image/png']);
  });
});
