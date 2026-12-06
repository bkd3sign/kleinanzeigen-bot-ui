import { applyImageLimits, filterImageCandidates, formatRejectMessage } from '@/lib/images/formats';
import { normalizeImages } from '@/lib/images/normalize-client';

export interface ImageProgress {
  done: number;
  total: number;
}

export const preparingLabel = (p: ImageProgress): string => `Bilder werden vorbereitet (${p.done}/${p.total})`;
/** Shared photos are read from the inbox and converted before a count exists. */
export const SHARED_PREPARING_LABEL = 'Geteilte Bilder werden vorbereitet …';

export interface PreparedImages {
  /** Normalized files that fit the per-ad cap. */
  toAdd: File[];
  capExceeded: boolean;
  /** Per-file problems (non-images, undecodable, bad format) for one toast. */
  messages: string[];
}

/**
 * Single entry for every add path (B3): candidate filter → sequential normalization → format/cap
 * limits on the normalized output. The caller owns queueing, progress state and toasts.
 */
export async function prepareImageBatch(
  files: File[],
  currentCount: number,
  onProgress?: (done: number, total: number) => void,
): Promise<PreparedImages> {
  const { accepted, rejected } = filterImageCandidates(files);
  const messages: string[] = [];
  if (rejected.length > 0) messages.push(formatRejectMessage(rejected));
  let normalized: File[] = [];
  if (accepted.length > 0) {
    const result = await normalizeImages(accepted, onProgress);
    normalized = result.files;
    messages.push(...result.errors);
  }
  const { toAdd, rejectedFormat, capExceeded } = applyImageLimits(normalized, currentCount);
  if (rejectedFormat.length > 0) messages.push(formatRejectMessage(rejectedFormat));
  return { toAdd, capExceeded, messages };
}
