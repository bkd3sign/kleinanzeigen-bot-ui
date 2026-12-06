import fs from 'fs';
import { createHash } from 'crypto';
import { mkdir, rename, rm, stat, utimes } from 'fs/promises';
import path from 'path';
import sharp from 'sharp';

/** Widths a client may request (`w` query of /api/images/file). */
export const THUMB_WIDTHS = [160, 320, 640] as const;
export type ThumbWidth = (typeof THUMB_WIDTHS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;
const JPEG_QUALITY = 75;

export function isThumbWidth(value: number): value is ThumbWidth {
  return (THUMB_WIDTHS as readonly number[]).includes(value);
}

/** Thumbnail cache of one workspace. Lives outside the ad folders, so the bot never sees it. */
export function thumbCacheDir(ws: string): string {
  return path.join(ws, '.cache', 'thumbs');
}

const UNUSED_MAX_AGE_MS = 30 * DAY_MS;
const CACHE_MAX_BYTES = 500 * 1024 * 1024;

/**
 * Deletes thumbnails not used for 30 days (hits touch the mtime daily), then the oldest ones while the
 * cache is still above 500 MB. Returns the number of deleted files.
 */
export function pruneThumbnails(ws: string, now: Date): number {
  const dir = thumbCacheDir(ws);
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  const files: { file: string; mtimeMs: number; size: number }[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const st = fs.statSync(file);
      if (st.isFile()) files.push({ file, mtimeMs: st.mtimeMs, size: st.size });
    } catch {
      // vanished meanwhile
    }
  }
  files.sort((a, b) => a.mtimeMs - b.mtimeMs);
  let total = files.reduce((sum, f) => sum + f.size, 0);
  let deleted = 0;
  for (const f of files) {
    const stale = now.getTime() - f.mtimeMs > UNUSED_MAX_AGE_MS;
    if (!stale && total <= CACHE_MAX_BYTES) break;
    fs.rmSync(f.file, { force: true });
    total -= f.size;
    deleted++;
  }
  return deleted;
}

export interface Thumbnail {
  path: string;
  mime: 'image/jpeg' | 'image/gif';
}

/**
 * Returns a JPEG thumbnail of `srcPath` (at most `width` px wide), cached per workspace under `<ws>/.cache/thumbs/` (key: relative source path,
 * width, source mtime). GIFs are returned as is; any generation error falls back to the original file. The caller serves the original with
 * its own MIME type when `path` equals `srcPath`.
 */
export async function getThumbnail(ws: string, srcPath: string, width: ThumbWidth): Promise<Thumbnail> {
  if (path.extname(srcPath).toLowerCase() === '.gif') {
    return { path: srcPath, mime: 'image/gif' };
  }
  try {
    const srcStat = await stat(srcPath);
    const key = createHash('sha1')
      .update(`${path.relative(ws, srcPath)}\0${width}\0${srcStat.mtimeMs}`)
      .digest('hex');
    const dir = thumbCacheDir(ws);
    const target = path.join(dir, `${key}.jpg`);

    const cached = await stat(target).catch(() => null);
    if (cached) {
      // Mark as used (cleanup deletes unused thumbnails), at most once per day.
      if (Date.now() - cached.mtimeMs > DAY_MS) {
        await utimes(target, new Date(), new Date()).catch(() => undefined);
      }
      return { path: target, mime: 'image/jpeg' };
    }

    await mkdir(dir, { recursive: true });
    const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
    try {
      await sharp(srcPath)
        .rotate()
        .resize({ width, withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: JPEG_QUALITY })
        .toFile(tmp);
      await rename(tmp, target);
    } catch (error) {
      await rm(tmp, { force: true });
      throw error;
    }
    return { path: target, mime: 'image/jpeg' };
  } catch {
    return { path: srcPath, mime: 'image/jpeg' };
  }
}
