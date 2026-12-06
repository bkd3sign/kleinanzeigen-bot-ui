import { MAX_AI_IMAGES } from '@/lib/images/formats';

/** Photos (data URLs) the AI provider can read: at most MAX_AI_IMAGES, unreadable ones skipped and logged once. */
export function usablePhotos(images: string[] | undefined): string[] {
  const photos = (images ?? []).slice(0, MAX_AI_IMAGES);
  const usable = photos.filter((url) => url.startsWith('data:image/'));
  if (usable.length < photos.length) console.warn(`[ai] skipped ${photos.length - usable.length} unreadable photo(s)`);
  return usable;
}
