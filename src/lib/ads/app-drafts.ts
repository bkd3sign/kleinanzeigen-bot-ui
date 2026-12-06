import fs from 'fs';
import path from 'path';
import { readAd } from '@/lib/yaml/ads';
import { getFirstImage, resolveImageFiles } from '@/lib/images/resolve';
import { toNFC } from '@/lib/images/normalize';
import { validatePathWithin, ApiError } from '@/lib/security/validation';
import type { AppDraftItem } from '@/types/ad';

/**
 * Online drafts imported by `download --ads=drafts`. The bot writes `<download.dir>/drafts/<draft-id>/ad_<draft-id>.yaml.draft`
 * plus images and skips any draft whose folder exists, so the folder stays after a takeover/discard (only a marker)
 * to keep the next import from bringing the draft back.
 */
export const APP_DRAFTS_DIR = 'drafts';
const DRAFT_SUFFIX = '.yaml.draft';
const RETIRED_MARKER = '.gui-imported.json';

export function resolveAppDraftsDir(downloadDir: string): string {
  return path.join(downloadDir, APP_DRAFTS_DIR);
}

function draftFileIn(dir: string): string | null {
  try {
    const name = fs.readdirSync(dir).find((f) => f.endsWith(DRAFT_SUFFIX));
    return name ? path.join(dir, name) : null;
  } catch {
    return null;
  }
}

/** Imported drafts not yet taken over or discarded, newest folder name first. */
export function listAppDrafts(workspace: string, downloadDir: string): AppDraftItem[] {
  const draftsDir = resolveAppDraftsDir(downloadDir);
  if (!fs.existsSync(draftsDir)) return [];
  const items: AppDraftItem[] = [];
  for (const entry of fs.readdirSync(draftsDir, { withFileTypes: true })) {
    // Skip the bot's half-written staging folders (".staging-…") and plain files.
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const file = draftFileIn(path.join(draftsDir, entry.name));
    if (!file) continue;
    const ad = readAd(file);
    const images = (ad.images as string[] | undefined) ?? [];
    items.push({
      draft_id: entry.name,
      file: toNFC(path.relative(workspace, file)),
      title: typeof ad.title === 'string' ? ad.title : '',
      category: typeof ad.category === 'string' && ad.category ? ad.category : null,
      price: typeof ad.price === 'number' ? ad.price : null,
      images: resolveImageFiles(path.dirname(file), images).length,
      first_image: getFirstImage(path.dirname(file), images),
    });
  }
  return items.sort((a, b) => b.draft_id.localeCompare(a.draft_id));
}

/**
 * Resolve a workspace-relative draft path. Only `<drafts>/<id>/*.yaml.draft` is accepted
 * (403 on traversal, 404 when missing), so the routes cannot touch any other file.
 */
export function findAppDraft(workspace: string, downloadDir: string, relFile: string): { path: string; ad: Record<string, unknown> } {
  const draftsDir = resolveAppDraftsDir(downloadDir);
  const abs = path.resolve(workspace, toNFC(relFile));
  validatePathWithin(abs, draftsDir);
  if (!abs.endsWith(DRAFT_SUFFIX) || path.dirname(path.dirname(abs)) !== path.resolve(draftsDir) || !fs.existsSync(abs)) {
    throw new ApiError(404, 'Entwurf nicht gefunden');
  }
  return { path: abs, ad: readAd(abs) };
}

/** Form prefill: an imported draft becomes a regular new ad (active by default). */
export function appDraftFormData(ad: Record<string, unknown>): Record<string, unknown> {
  const data = { ...ad };
  delete data.active;
  return data;
}

/**
 * Copy the draft images listed in `imageNames` into `destDir` (existing files win).
 * Returns the names that were copied.
 */
export function copyAppDraftImages(draftPath: string, destDir: string, imageNames: string[]): string[] {
  const srcDir = path.dirname(draftPath);
  const available = new Set(resolveImageFiles(srcDir, imageNames));
  const copied: string[] = [];
  for (const name of available) {
    const dest = path.join(destDir, path.basename(name));
    if (fs.existsSync(dest)) continue;
    fs.copyFileSync(path.join(srcDir, name), dest);
    copied.push(path.basename(name));
  }
  return copied;
}

/**
 * Remove the draft file and its images but keep the folder with a marker, so the bot's
 * "already imported" check stays true. `adFile` = where it was taken over to (null = discarded).
 */
export function retireAppDraft(draftPath: string, adFile: string | null): void {
  const dir = path.dirname(draftPath);
  for (const name of fs.readdirSync(dir)) {
    if (name === RETIRED_MARKER) continue;
    fs.rmSync(path.join(dir, name), { recursive: true, force: true });
  }
  fs.writeFileSync(
    path.join(dir, RETIRED_MARKER),
    JSON.stringify({ retired_at: new Date().toISOString(), ad_file: adFile }, null, 2),
    'utf-8',
  );
}
