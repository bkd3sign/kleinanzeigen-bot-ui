// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { NextRequest } from 'next/server';
import { MAX_UPLOAD_SIZE } from '@/lib/images/upload';

let adDir: string;
const writeAd = vi.fn();

vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: vi.fn(async () => ({ id: 'u', workspace: '/unused' })),
}));
vi.mock('@/lib/yaml/ads', () => ({
  findAdByFile: vi.fn(() => ({ path: path.join(adDir, 'ad.yaml'), ad: adImagesRef.current })),
  writeAd: (...args: unknown[]) => writeAd(...args),
}));

const adImagesRef: { current: { images: string[] } } = { current: { images: [] } };

beforeEach(() => {
  adImagesRef.current = { images: [] };
});

const JPEG_HEAD = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);

function jpeg(totalBytes: number): Buffer {
  return Buffer.concat([JPEG_HEAD, Buffer.alloc(totalBytes - JPEG_HEAD.length)]);
}

async function post(files: Array<{ name: string; data: Buffer }>) {
  const form = new FormData();
  for (const f of files) form.append('files', new File([new Uint8Array(f.data)], f.name, { type: 'image/jpeg' }));
  const { POST } = await import('../route');
  return POST(new NextRequest('http://localhost/api/images/upload?file=ads/a/ad.yaml', { method: 'POST', body: form }));
}

beforeEach(() => {
  adDir = fs.mkdtempSync(path.join(os.tmpdir(), 'imgupload-test-'));
  writeAd.mockClear();
});

afterEach(() => {
  fs.rmSync(adDir, { recursive: true, force: true });
});

describe('POST /api/images/upload — size limit', () => {
  it('file over MAX_UPLOAD_SIZE lands in rejected, others still saved', async () => {
    const res = await post([
      { name: 'huge.jpg', data: jpeg(MAX_UPLOAD_SIZE + 1) },
      { name: 'small.jpg', data: jpeg(64) },
    ]);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.uploaded).toEqual(['small.jpg']);
    expect(body.rejected).toHaveLength(1);
    expect(body.rejected[0].name).toBe('huge.jpg');
    expect(fs.existsSync(path.join(adDir, 'huge.jpg'))).toBe(false);
    expect(fs.existsSync(path.join(adDir, 'small.jpg'))).toBe(true);
    expect(body.images).toEqual(['small.jpg']);
  });

  it('a file exactly at the limit is accepted', async () => {
    const res = await post([{ name: 'edge.jpg', data: jpeg(MAX_UPLOAD_SIZE) }]);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.uploaded).toEqual(['edge.jpg']);
    expect(body.rejected).toEqual([]);
  });
});

describe('POST /api/images/upload — extension allowlist', () => {
  it.each(['ad_other.yaml', 'notes.txt', 'run.sh', 'noext'])('rejects %s even with valid image bytes and writes nothing', async (name) => {
    const res = await post([{ name, data: jpeg(64) }]);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.uploaded).toEqual([]);
    expect(body.rejected).toEqual([expect.objectContaining({ name, reason: expect.stringContaining('Dateityp') })]);
    expect(fs.readdirSync(adDir)).toEqual([]);
  });

  it('accepts the image extensions case-insensitively', async () => {
    const res = await post([{ name: 'A.JPG', data: jpeg(64) }]);
    expect((await res.json()).uploaded).toEqual(['A.jpg']);
  });
});

describe('POST /api/images/upload — per-ad cap with pre-listed names (create flow)', () => {
  it('refills all 20 files whose names the saved ad already lists (create flow)', async () => {
    adImagesRef.current = { images: Array.from({ length: 20 }, (_, i) => `p${i}.jpg`) };
    const res = await post(Array.from({ length: 20 }, (_, i) => ({ name: `p${i}.jpg`, data: jpeg(64) })));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.uploaded).toHaveLength(20);
    expect(body.rejected).toEqual([]);
    expect(body.images).toHaveLength(20);
  });

  it('still rejects a 21st image whose name is not listed', async () => {
    adImagesRef.current = { images: Array.from({ length: 20 }, (_, i) => `p${i}.jpg`) };
    const res = await post([{ name: 'new21.jpg', data: jpeg(64) }]);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.uploaded).toEqual([]);
    expect(body.rejected).toHaveLength(1);
    expect(body.rejected[0].reason).toContain('Maximal 20 Bilder');
  });

  it('accepts a missing-slot refill when the ad is not yet at the cap', async () => {
    adImagesRef.current = { images: ['a.jpg', 'b.jpg'] };
    const res = await post([{ name: 'a.jpg', data: jpeg(64) }, { name: 'c.jpg', data: jpeg(64) }]);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.uploaded).toEqual(['a.jpg', 'c.jpg']);
    expect(body.rejected).toEqual([]);
    expect(body.images).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
  });
});
