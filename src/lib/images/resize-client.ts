/**
 * Client-side image compression for AI vision requests: every image is drawn to a canvas and exported as JPEG, so the payload stays small
 * regardless of source format or file size; images larger than AI_IMAGE_MAX_DIM are scaled down proportionally first.
 * Compression is unconditional because the request limit is total JSON body size, not pixels.
 */
import { decodeAndScale } from '@/lib/images/normalize-client';

const AI_IMAGE_MAX_DIM = 1536;
const AI_IMAGE_QUALITY = 0.8;

/**
 * Compress (and optionally resize) an image file for AI vision.
 * Always returns a JPEG data URL — typically 100-400 KB per image.
 */
export async function resizeImageForAi(file: File): Promise<string> {
  const canvas = await decodeAndScale(file, AI_IMAGE_MAX_DIM);
  try {
    return canvas.toDataURL('image/jpeg', AI_IMAGE_QUALITY);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Resize a batch of images for AI vision strictly one after another (parallel full-res decodes would OOM mobile devices). Images that
 * fail to decode are skipped and returned by name, so neither a corrupt image nor a large batch aborts generation.
 */
export async function resizeImagesForAi(files: File[]): Promise<{ images: string[]; failed: string[] }> {
  const images: string[] = [];
  const failed: string[] = [];
  for (const file of files) {
    try {
      images.push(await resizeImageForAi(file));
    } catch {
      failed.push(file.name);
    }
  }
  return { images, failed };
}
