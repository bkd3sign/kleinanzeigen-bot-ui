import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import sharp from 'sharp';
import {
  UPLOAD_JPEG_QUALITY,
  UPLOAD_MAX_EDGE,
  makeThumbnail,
  normalizeImageForUpload,
  normalizeImages,
} from '../normalize-client';
import { MAX_UPLOAD_SIZE, filterImageCandidates } from '../formats';

interface FakeBitmap {
  width: number;
  height: number;
  close: ReturnType<typeof vi.fn>;
}

let bitmaps: FakeBitmap[];
let inFlight: number;
let maxInFlight: number;
let canvases: Array<{ width: number; height: number; toBlob: ReturnType<typeof vi.fn> }>;
let drawn: Array<{ w: number; h: number }>;
let calls: string[];
let dims: { width: number; height: number };
let decodeFails: (file: File) => boolean;
let toBlobResult: () => Blob | null;

const file = (name: string, type = 'image/jpeg', size = 8) => new File([new Uint8Array(size)], name, { type });

const failingImage = () =>
  class {
    onerror: (() => void) | null = null;
    set src(_v: string) { queueMicrotask(() => this.onerror?.()); }
  };

beforeEach(() => {
  bitmaps = [];
  inFlight = 0;
  maxInFlight = 0;
  canvases = [];
  drawn = [];
  calls = [];
  dims = { width: 4000, height: 3000 };
  decodeFails = () => false;
  toBlobResult = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });

  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async (f: File, options?: unknown) => {
      expect(options).toEqual({ imageOrientation: 'from-image' });
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 1));
      inFlight--;
      if (decodeFails(f)) throw new Error('cannot decode');
      const bitmap: FakeBitmap = { ...dims, close: vi.fn() };
      bitmaps.push(bitmap);
      return bitmap;
    }),
  );

  const realCreate = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag: string, opts?: ElementCreationOptions) => {
    if (tag !== 'canvas') return realCreate(tag, opts);
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        fillStyle: '',
        fillRect: (...args: number[]) => { calls.push(`fillRect ${args.join(',')}`); },
        drawImage: (_src: unknown, _x: number, _y: number, w: number, h: number) => {
          calls.push('drawImage');
          drawn.push({ w, h });
        },
      }),
      toBlob: vi.fn((cb: (b: Blob | null) => void) => cb(toBlobResult())),
      toDataURL: vi.fn(() => 'data:image/jpeg;base64,AAAA'),
    };
    canvases.push(canvas);
    return canvas as unknown as HTMLCanvasElement;
  });
  URL.createObjectURL = vi.fn(() => 'blob:thumb');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('normalizeImageForUpload', () => {
  it('scales a 8000×6000 image to 2048 long edge', async () => {
    dims = { width: 8000, height: 6000 };
    const result = await normalizeImageForUpload(file('big.jpg'));
    expect('file' in result).toBe(true);
    expect(drawn).toEqual([{ w: UPLOAD_MAX_EDGE, h: 1536 }]);
  });

  it('keeps small images at original size but re-encodes to jpeg', async () => {
    dims = { width: 800, height: 600 };
    const result = await normalizeImageForUpload(file('IMG_1.PNG', 'image/png'));
    expect(drawn).toEqual([{ w: 800, h: 600 }]);
    if (!('file' in result)) throw new Error('expected a file');
    expect(result.file.name).toBe('IMG_1.jpg');
    expect(result.file.type).toBe('image/jpeg');
    expect(canvases[0].toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', UPLOAD_JPEG_QUALITY);
  });

  it('converts HEIC by extension to a .jpg file', async () => {
    const result = await normalizeImageForUpload(file('photo.heic', ''));
    if (!('file' in result)) throw new Error('expected a file');
    expect(result.file.name).toBe('photo.jpg');
  });

  it('gif returned unchanged', async () => {
    const gif = file('anim.gif', 'image/gif', 1024);
    const result = await normalizeImageForUpload(gif);
    expect(result).toEqual({ file: gif });
    expect((result as { file: File }).file).toBe(gif);
    expect(createImageBitmap).not.toHaveBeenCalled();
  });

  it('gif over the upload cap returns an error', async () => {
    const result = await normalizeImageForUpload(file('big.gif', 'image/gif', MAX_UPLOAD_SIZE + 1));
    expect('error' in result).toBe(true);
  });

  it('undecodable heic returns clear error', async () => {
    decodeFails = () => true;
    // The <img> fallback cannot decode either.
    vi.stubGlobal('Image', failingImage());
    URL.revokeObjectURL = vi.fn();
    const result = await normalizeImageForUpload(file('IMG_1.HEIC', 'image/heic'));
    expect(result).toEqual({ error: 'Format HEIC kann dieses Gerät nicht umwandeln – bitte als JPG teilen' });
  });

  it('falls back to <img> when createImageBitmap fails', async () => {
    decodeFails = () => true;
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'Image',
      class {
        onload: (() => void) | null = null;
        naturalWidth = 1000;
        naturalHeight = 500;
        set src(v: string) { if (v) queueMicrotask(() => this.onload?.()); }
      },
    );
    const result = await normalizeImageForUpload(file('x.webp', 'image/webp'));
    expect('file' in result).toBe(true);
    expect(drawn).toEqual([{ w: 1000, h: 500 }]);
  });

  it('returns an error when the canvas cannot encode', async () => {
    toBlobResult = () => null;
    const result = await normalizeImageForUpload(file('a.jpg'));
    expect('error' in result).toBe(true);
  });

  it('closes bitmap after use and frees the canvas', async () => {
    await normalizeImageForUpload(file('a.jpg'));
    expect(bitmaps).toHaveLength(1);
    expect(bitmaps[0].close).toHaveBeenCalledTimes(1);
    expect(canvases[0].width).toBe(0);
    expect(canvases[0].height).toBe(0);
  });

  it('closes the bitmap even when the canvas is unavailable', async () => {
    vi.mocked(document.createElement).mockImplementation(
      () => ({ width: 0, height: 0, getContext: () => null }) as unknown as HTMLCanvasElement,
    );
    const result = await normalizeImageForUpload(file('a.jpg'));
    expect('error' in result).toBe(true);
    expect(bitmaps[0].close).toHaveBeenCalledTimes(1);
  });

  it('transparent areas are filled white before jpeg encoding', async () => {
    dims = { width: 100, height: 50 };
    await normalizeImageForUpload(file('logo.png', 'image/png'));
    expect(calls).toEqual(['fillRect 0,0,100,50', 'drawImage']);
  });

  it('does not decode a file it produced a second time (AI → form hand-off)', async () => {
    const first = await normalizeImageForUpload(file('a.heic', ''));
    if (!('file' in first)) throw new Error('expected a file');
    vi.mocked(createImageBitmap).mockClear();
    const second = await normalizeImageForUpload(first.file);
    expect((second as { file: File }).file).toBe(first.file);
    expect(createImageBitmap).not.toHaveBeenCalled();
  });
});

describe('normalizeImages', () => {
  it('never runs two decodes concurrently', async () => {
    const files = Array.from({ length: 8 }, (_, i) => file(`p${i}.jpg`));
    const result = await normalizeImages(files);
    expect(result.files).toHaveLength(8);
    expect(maxInFlight).toBe(1);
  });

  it('keeps order, reports progress and collects per-file errors', async () => {
    decodeFails = (f) => f.name === 'bad.heic';
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal('Image', failingImage());
    const progress: Array<[number, number]> = [];
    const result = await normalizeImages(
      [file('a.jpg'), file('bad.heic', 'image/heic'), file('c.png', 'image/png')],
      (done, total) => progress.push([done, total]),
    );
    expect(result.files.map((f) => f.name)).toEqual(['a.jpg', 'c.jpg']);
    expect(result.errors).toEqual(['bad.heic: Format HEIC kann dieses Gerät nicht umwandeln – bitte als JPG teilen']);
    expect(progress).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
  });

  it('photo.png and photo.jpg stay two files with unique names', async () => {
    const result = await normalizeImages([
      file('photo.png', 'image/png'),
      file('photo.jpg'),
      file('photo.HEIC', 'image/heic'),
      file('photo.gif', 'image/gif'),
    ]);
    expect(result.files.map((f) => f.name)).toEqual(['photo.jpg', 'photo_2.jpg', 'photo_3.jpg', 'photo.gif']);
    expect(new Set(result.files.map((f) => f.name)).size).toBe(4);
    expect(result.files.every((f, i) => (i === 3 ? f.type === 'image/gif' : f.type === 'image/jpeg'))).toBe(true);
  });
});

describe('makeThumbnail', () => {
  it('returns an object URL of a small JPEG', async () => {
    dims = { width: 4000, height: 3000 };
    const url = await makeThumbnail(file('a.jpg'));
    expect(url).toBe('blob:thumb');
    expect(drawn).toEqual([{ w: 256, h: 192 }]);
    expect(bitmaps[0].close).toHaveBeenCalledTimes(1);
    expect(canvases[0].width).toBe(0);
  });
});

describe('filterImageCandidates', () => {
  it('accepts any image MIME or known extension and rejects the rest', () => {
    const { accepted, rejected } = filterImageCandidates([
      file('a.heic', ''),
      file('b.unknown', 'image/x-fancy'),
      file('c.AVIF', ''),
      file('notes.pdf', 'application/pdf'),
    ]);
    expect(accepted.map((f) => f.name)).toEqual(['a.heic', 'b.unknown', 'c.AVIF']);
    expect(rejected).toEqual(['notes.pdf']);
  });
});

describe('metadata', () => {
  it('output has no EXIF (JPEG without APP1 segment)', async () => {
    // Real encoder: sharp drops metadata unless withMetadata() is requested, like canvas.toBlob does.
    const withExif = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#808080' } })
      .jpeg()
      .withExif({ IFD0: { Copyright: 'secret', Make: 'PhoneCo' } })
      .toBuffer();
    const hasApp1 = (buf: Buffer) => buf.includes(Buffer.from('Exif\0\0', 'binary'));
    expect(hasApp1(withExif)).toBe(true);
    const reencoded = await sharp(withExif).jpeg().toBuffer();
    expect(hasApp1(reencoded)).toBe(false);

    // And the normalizer always goes through the encoder with a fixed mime/quality.
    await normalizeImageForUpload(file('a.jpg'));
    expect(canvases[0].toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', UPLOAD_JPEG_QUALITY);
  });
});
