import path from 'path';
import { globSync } from 'glob';
import { ALLOWED_IMAGE_EXTENSIONS } from '@/lib/images/upload';
import { toNFC } from '@/lib/images/normalize';

/** True when `match` lies inside `adDir` (a glob like `../other/*.jpg` must not escape it). */
function isInsideDir(adDir: string, match: string): boolean {
  const rel = path.relative(adDir, match);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

/**
 * Absolute on-disk paths of the ad's images: allowed extensions only, inside `adDir`, deduplicated.
 * Raw glob paths (not NFC) so file operations hit NFD names on Linux too.
 */
export function resolveImageMatches(adDir: string, imagePatterns: string[]): string[] {
  const resolved: string[] = [];
  const seen = new Set<string>();

  for (const pattern of imagePatterns) {
    for (const match of globSync(path.join(adDir, pattern)).sort()) {
      if (ALLOWED_IMAGE_EXTENSIONS.has(path.extname(match).toLowerCase()) && isInsideDir(adDir, match) && !seen.has(match)) {
        resolved.push(match);
        seen.add(match);
      }
    }
  }

  return resolved;
}

export function resolveImageFiles(
  adDir: string,
  imagePatterns: string[],
): string[] {
  // globSync returns NFD on macOS HFS+/APFS — normalize to NFC for Linux compat
  const rels = resolveImageMatches(adDir, imagePatterns).map((match) => toNFC(path.relative(adDir, match)));
  return [...new Set(rels)];
}

export function getFirstImage(
  adDir: string,
  imagePatterns: string[],
): string | null {
  for (const pattern of imagePatterns) {
    const [first] = resolveImageMatches(adDir, [pattern]);
    if (first) return toNFC(path.relative(adDir, first));
  }
  return null;
}
