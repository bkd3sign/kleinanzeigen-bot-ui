import { withUniqueName } from '@/lib/images/unique-name';
import { isMarkedNormalized, markNormalized } from '@/lib/images/normalized-mark';
/**
 * Client-side image normalization for ad uploads: phone photos (12+ MP HEIC/JPEG/WebP) are decoded once, scaled to a long edge of
 * UPLOAD_MAX_EDGE and re-encoded as JPEG, which drops all metadata (EXIF incl. GPS). GIFs are kept untouched (animation).
 * Decoding is strictly sequential, as parallel full-resolution decodes of 20 photos would crash mobile browsers.
 */
import { MAX_UPLOAD_SIZE } from '@/lib/images/formats';

export const UPLOAD_MAX_EDGE = 2048;
export const UPLOAD_JPEG_QUALITY = 0.85;

const THUMBNAIL_QUALITY = 0.7;

type Decoded = { source: CanvasImageSource; width: number; height: number; release: () => void };

function loadWithImageElement(file: File): Promise<Decoded> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, release: () => { img.src = ''; } });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Failed to load image: ${file.name}`));
    };
    img.src = url;
  });
}

async function decode(file: File): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch {
      // Some browsers cannot decode a format through createImageBitmap but can through <img>.
    }
  }
  return loadWithImageElement(file);
}

/**
 * Decode `file` (EXIF orientation applied) and draw it once on a canvas whose long edge is at most
 * `maxEdge`. The decoded bitmap is released before returning. Callers must set canvas
 * width/height to 0 when done so the backing store is freed.
 */
export async function decodeAndScale(file: File, maxEdge: number): Promise<HTMLCanvasElement> {
  const decoded = await decode(file);
  try {
    const { width, height } = decoded;
    if (!width || !height) throw new Error(`Image has no size: ${file.name}`);
    const scale = Math.min(1, maxEdge / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      canvas.width = 0;
      canvas.height = 0;
      throw new Error('Canvas not available');
    }
    // JPEG has no alpha: transparent areas would turn black, so paint white first.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(decoded.source, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    decoded.release();
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

function extensionOf(name: string): string {
  return name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
}

function isGif(file: File): boolean {
  return file.type === 'image/gif' || extensionOf(file.name) === 'gif';
}

function formatLabel(file: File): string {
  const ext = extensionOf(file.name);
  if (ext) return ext.toUpperCase();
  const sub = file.type.startsWith('image/') ? file.type.slice('image/'.length) : '';
  return sub ? sub.toUpperCase() : 'Bild';
}

function jpgName(name: string): string {
  const dot = name.lastIndexOf('.');
  return `${dot > 0 ? name.slice(0, dot) : name}.jpg`;
}

const undecodableMessage = (file: File): string =>
  `Format ${formatLabel(file)} kann dieses Gerät nicht umwandeln – bitte als JPG teilen`;

/**
 * Scale to UPLOAD_MAX_EDGE and re-encode as JPEG (metadata dropped). GIFs pass through unchanged
 * after a size check. Never throws: undecodable files return a German error message.
 */
export async function normalizeImageForUpload(file: File): Promise<{ file: File } | { error: string }> {
  if (isMarkedNormalized(file)) return { file };
  if (isGif(file)) {
    if (file.size > MAX_UPLOAD_SIZE) {
      return { error: `Datei ist größer als ${MAX_UPLOAD_SIZE / (1024 * 1024)} MB` };
    }
    return { file };
  }

  let canvas: HTMLCanvasElement;
  try {
    canvas = await decodeAndScale(file, UPLOAD_MAX_EDGE);
  } catch {
    return { error: undecodableMessage(file) };
  }
  try {
    const blob = await canvasToBlob(canvas, UPLOAD_JPEG_QUALITY);
    if (!blob) return { error: undecodableMessage(file) };
    const out = new File([blob], jpgName(file.name), { type: 'image/jpeg', lastModified: file.lastModified });
    markNormalized(out);
    return { file: out };
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * Normalize files one after another (never in parallel). Failed files are reported as
 * `<name>: <reason>` in `errors`; the rest is returned in input order.
 */
export async function normalizeImages(
  files: File[],
  onProgress?: (done: number, total: number) => void,
): Promise<{ files: File[]; errors: string[] }> {
  const out: File[] = [];
  const errors: string[] = [];
  // Different sources can map to one name (photo.png + photo.jpg → photo.jpg): keep both.
  const usedNames = new Set<string>();
  onProgress?.(0, files.length);
  for (let i = 0; i < files.length; i++) {
    const result = await normalizeImageForUpload(files[i]);
    if ('error' in result) {
      errors.push(`${files[i].name}: ${result.error}`);
    } else {
      // withUniqueName keeps the „already converted“ mark when it has to rename.
      out.push(withUniqueName(result.file, usedNames));
    }
    onProgress?.(i + 1, files.length);
  }
  return { files: out, errors };
}

/** Object URL of a small JPEG preview. The caller revokes it. */
export async function makeThumbnail(file: File, edge = 256): Promise<string> {
  const canvas = await decodeAndScale(file, edge);
  try {
    const blob = await canvasToBlob(canvas, THUMBNAIL_QUALITY);
    if (!blob) throw new Error(`Thumbnail failed: ${file.name}`);
    return URL.createObjectURL(blob);
  } finally {
    releaseCanvas(canvas);
  }
}
