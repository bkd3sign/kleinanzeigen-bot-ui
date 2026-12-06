import { currentViewer } from '@/lib/pwa/share-inbox';
import type { ThumbWidth } from './thumbnails';

export interface ThumbImageProps {
  src: string;
  srcSet: string;
  sizes: string;
}

/** 32-bit FNV-1a of the user id in hex: enough to keep two users' cache entries apart, reveals nothing readable. */
function shortHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Thumbnails are cached by the browser and the service worker by address, and the address of a photo does not name its
 * owner. The signed-in user's key is part of it, so on a shared phone nobody gets another user's cached thumbnail.
 * The server ignores the parameter.
 */
function fileUrl(file: string, name: string, width: ThumbWidth): string {
  const viewer = currentViewer();
  const owner = viewer ? `&u=${shortHash(viewer)}` : '';
  return `/api/images/file?file=${encodeURIComponent(file)}&name=${encodeURIComponent(name)}&w=${width}${owner}`;
}

/** Single thumbnail URL (gallery tiles, small previews): 320 px, or 160 px with data saver. */
export function thumbUrl(file: string, name: string, saveData: boolean): string {
  return fileUrl(file, name, saveData ? 160 : 320);
}

/**
 * List/card image attributes: 320w + 640w, or 160w + 320w with data saver. `compact` (cells of a few dozen pixels, like
 * the table's 40 px thumbnail) always takes the small pair: 160 px already covers three times the density there.
 */
export function thumbImageProps(file: string, name: string, saveData: boolean, sizes: string, compact = false): ThumbImageProps {
  const [small, large]: [ThumbWidth, ThumbWidth] = saveData || compact ? [160, 320] : [320, 640];
  return {
    src: fileUrl(file, name, small),
    srcSet: `${fileUrl(file, name, small)} ${small}w, ${fileUrl(file, name, large)} ${large}w`,
    sizes,
  };
}
