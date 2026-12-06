import { MAX_AI_IMAGES } from '@/lib/images/formats';
import { resizeImagesForAi } from '@/lib/images/resize-client';

type GetImage = (url: string) => Promise<Response>;
type Resize = typeof resizeImagesForAi;

/**
 * Photos of a saved ad for the AI, shrunk in the browser exactly like the generator's: loaded from the
 * image route (same-origin, session cookie; main photo first, at most MAX_AI_IMAGES) and resized to
 * ≤ 1536 px JPEG data URLs. A photo that cannot be loaded or decoded is skipped; one warning names them all.
 */
export async function loadAdPhotosForAi(
  adFile: string | undefined,
  names: string[],
  getImage: GetImage = (url) => fetch(url),
  resize: Resize = resizeImagesForAi,
): Promise<string[]> {
  if (!adFile || names.length === 0) return [];

  const files: File[] = [];
  const failed: string[] = [];
  for (const name of names.slice(0, MAX_AI_IMAGES)) {
    try {
      const res = await getImage(`/api/images/file?file=${encodeURIComponent(adFile)}&name=${encodeURIComponent(name)}`);
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      files.push(new File([blob], name, { type: blob.type }));
    } catch {
      failed.push(name);
    }
  }
  const resized = files.length > 0 ? await resize(files) : { images: [], failed: [] };
  failed.push(...resized.failed);
  if (failed.length > 0) console.warn(`[ai] skipped ${failed.length} photo(s) that could not be loaded: ${failed.join(', ')}`);
  return resized.images;
}
