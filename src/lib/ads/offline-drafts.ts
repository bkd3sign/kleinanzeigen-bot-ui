import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { ApiError } from '@/lib/security/validation';
import { MAX_AD_IMAGES } from '@/lib/images/formats';
import { offlineDraftFieldsSchema } from '@/lib/ads/offline-draft-fields';
import { isValidImage, MAX_UPLOAD_SIZE } from '@/lib/images/upload';

/**
 * Drafts written offline on a device (Task 8) and uploaded by the service worker: one folder per draft,
 * `<workspace>/.offline-drafts/<id>/draft.json` plus `img-<n>.jpg|gif|png`. The panel thumbnails are served by
 * `/api/images/file?file=.offline-drafts/<id>/draft.json&name=img-<n>.jpg` (the only image route an `<img>` can use).
 */
export const OFFLINE_DRAFTS_DIR = '.offline-drafts';
const META_FILE = 'draft.json';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE_EXT_BY_MIME = { jpg: 'image/jpeg', gif: 'image/gif', png: 'image/png' } as const;
type ImageExt = keyof typeof IMAGE_EXT_BY_MIME;

/** The upload body: the ad fields (validated by the same schema the device writes them with) plus the photo bookkeeping. */
export const offlineDraftMetaSchema = offlineDraftFieldsSchema.extend({
  createdAt: z.string().min(1).max(40),
  imageCount: z.number().int().min(0).max(MAX_AD_IMAGES),
});

export type OfflineDraftMeta = z.output<typeof offlineDraftMetaSchema> & {
  id: string;
  /** Listing only: every one of the `imageCount` photos is on the server. */
  complete?: boolean;
  /** Listing only: file name of photo `n` at index `n` (empty string = not uploaded yet). */
  images?: string[];
};

export function isOfflineDraftId(id: string): boolean {
  return UUID_RE.test(id);
}

function assertId(id: string): void {
  if (!isOfflineDraftId(id)) throw new ApiError(400, 'Ungültige Entwurfs-ID');
}

function assertIndex(n: number): void {
  if (!Number.isInteger(n) || n < 0 || n >= MAX_AD_IMAGES) throw new ApiError(400, 'Ungültiger Bildindex');
}

function draftDir(workspace: string, id: string): string {
  assertId(id);
  return path.join(workspace, OFFLINE_DRAFTS_DIR, id.toLowerCase());
}

/** The stored file name of photo `n`, whatever its extension. */
function findImage(dir: string, n: number): { name: string; ext: ImageExt } | null {
  for (const ext of Object.keys(IMAGE_EXT_BY_MIME) as ImageExt[]) {
    const name = `img-${n}.${ext}`;
    if (fs.existsSync(path.join(dir, name))) return { name, ext };
  }
  return null;
}

function detectExt(buffer: Buffer): ImageExt {
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (buffer.subarray(0, 3).toString('ascii') === 'GIF') return 'gif';
  return 'png';
}

/** Creates or replaces `draft.json`; repeating it with the same id never duplicates anything. */
export function putOfflineDraftMeta(workspace: string, id: string, meta: Omit<OfflineDraftMeta, 'id' | 'complete' | 'images'>): void {
  const dir = draftDir(workspace, id);
  fs.mkdirSync(dir, { recursive: true });
  const stored: OfflineDraftMeta = { ...meta, id: id.toLowerCase() };
  const tmp = path.join(dir, `${META_FILE}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(stored));
  fs.renameSync(tmp, path.join(dir, META_FILE));
}

/** Replaces photo `n` (idempotent). Only real image bytes within the upload limit are stored. */
export function putOfflineDraftImage(workspace: string, id: string, n: number, buffer: Buffer): void {
  assertIndex(n);
  if (buffer.length > MAX_UPLOAD_SIZE) throw new ApiError(413, `Datei ist größer als ${MAX_UPLOAD_SIZE / (1024 * 1024)} MB`);
  if (!isValidImage(buffer)) throw new ApiError(400, 'Datei ist kein gültiges Bild (ungültige Bilddaten)');
  const dir = draftDir(workspace, id);
  fs.mkdirSync(dir, { recursive: true });
  const previous = findImage(dir, n);
  const name = `img-${n}.${detectExt(buffer)}`;
  // Never write to the final name: a cut-off file would count as a stored photo and the device would drop its copy.
  const tmp = path.join(dir, `${name}.tmp`);
  try {
    fs.writeFileSync(tmp, buffer);
    if (fs.statSync(tmp).size !== buffer.length) throw new ApiError(500, 'Bild konnte nicht vollständig gespeichert werden');
    fs.renameSync(tmp, path.join(dir, name));
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
  if (previous && previous.name !== name) fs.rmSync(path.join(dir, previous.name), { force: true });
}

function readMeta(dir: string): OfflineDraftMeta | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, META_FILE), 'utf8')) as OfflineDraftMeta;
    return raw && typeof raw.id === 'string' ? raw : null;
  } catch {
    return null;
  }
}

function withImages(dir: string, meta: OfflineDraftMeta): OfflineDraftMeta {
  const images: string[] = [];
  for (let n = 0; n < meta.imageCount; n++) images.push(findImage(dir, n)?.name ?? '');
  return { ...meta, images, complete: images.every(Boolean) };
}

/** Oldest first. A draft whose photos are not all there yet is listed with `complete: false`. */
export function listOfflineDrafts(workspace: string): OfflineDraftMeta[] {
  const root = path.join(workspace, OFFLINE_DRAFTS_DIR);
  let entries: string[];
  try {
    entries = fs.readdirSync(root);
  } catch {
    return [];
  }
  const drafts: OfflineDraftMeta[] = [];
  for (const entry of entries) {
    if (!isOfflineDraftId(entry)) continue;
    const dir = path.join(root, entry);
    const meta = readMeta(dir);
    if (meta) drafts.push(withImages(dir, meta));
  }
  return drafts.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** One draft with its photo status, or null when it does not exist in this workspace. */
export function getOfflineDraft(workspace: string, id: string): OfflineDraftMeta | null {
  const dir = draftDir(workspace, id);
  const meta = readMeta(dir);
  return meta ? withImages(dir, meta) : null;
}

export function readOfflineDraftImage(workspace: string, id: string, n: number): { buffer: Buffer; mime: string } | null {
  assertIndex(n);
  const dir = draftDir(workspace, id);
  const found = findImage(dir, n);
  if (!found) return null;
  return { buffer: fs.readFileSync(path.join(dir, found.name)), mime: IMAGE_EXT_BY_MIME[found.ext] };
}

export function deleteOfflineDraft(workspace: string, id: string): boolean {
  const dir = draftDir(workspace, id);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}
