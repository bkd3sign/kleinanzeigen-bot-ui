import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { adUpdateSchema } from '@/validation/schemas';
import { getCurrentUser } from '@/lib/auth/middleware';
import { findAdByFile, readAd, writeAd, applyAdUpdates } from '@/lib/yaml/ads';
import { loadCatAttrsData, translateAttrValues } from '@/lib/ads/normalize-attributes';
import { computeContentHash } from '@/lib/ads/content-hash';
import { toNFC } from '@/lib/images/normalize';
import path from 'path';
import { unlink, rm } from 'fs/promises';
import { existsSync, readdirSync } from 'fs';
import { resolveImageMatches } from '@/lib/images/resolve';
import {
  archiveAdFolder,
  unarchiveAdFolder,
  resolveArchiveDir,
  resolveArchiveSubDir,
  ARCHIVE_SUBDIR_ADS,
  ARCHIVE_SUBDIR_DOWNLOADS,
  type ArchiveOrigin,
} from '@/lib/bot/archive';
import { resolveDownloadDir, resolveAdsDir } from '@/lib/bot/hooks';
import { loadReservedIds } from '@/lib/stats/stats-fetcher';
import { updateShippingReview } from '@/lib/ads/shipping-review';
import { missingRequiredPrice } from '@/lib/ads/pricing';
import { readJsonBody } from '@/lib/api/request-body';
import { removeFromQueue } from '@/lib/publish-throttle/store';

interface RouteContext {
  params: Promise<{ filename: string[] }>;
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { filename } = await context.params;
    const filePath = filename.join('/');

    const result = await findAdByFile(filePath, user.workspace);
    if (!result) {
      return NextResponse.json({ detail: `Datei ${filePath} nicht gefunden` }, { status: 404 });
    }

    const { path: resolvedPath, ad } = result;

    // Normalize text-based attributes on read and write back if changed
    const catData = loadCatAttrsData();
    const category = String(ad.category ?? '');
    if (catData && category && ad.special_attributes) {
      const original = ad.special_attributes as Record<string, string>;
      const translated = translateAttrValues(original, category, catData);
      const changed = Object.keys(translated).some(k => translated[k] !== original[k]);
      if (changed) {
        ad.special_attributes = translated;
        if (ad.content_hash) ad.content_hash = computeContentHash(ad);
        writeAd(resolvedPath, ad);
      }
    }

    ad.file = toNFC(path.relative(user.workspace, resolvedPath));
    return NextResponse.json(ad);
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { filename } = await context.params;
    const filePath = filename.join('/');

    const body = await readJsonBody(request);
    const parsed = adUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' },
        { status: 400 },
      );
    }

    const result = await findAdByFile(filePath, user.workspace);
    if (!result) {
      return NextResponse.json({ detail: `Datei ${filePath} nicht gefunden` }, { status: 404 });
    }

    const { path: resolvedPath, ad } = result;
    const wasActive = ad.active !== false;

    const updateData = Object.fromEntries(
      Object.entries(parsed.data).filter(([, v]) => v !== undefined),
    );
    applyAdUpdates(ad, updateData, loadCatAttrsData());
    // e.g. bulk "Festpreis" on a GIVE_AWAY ad (stored without price): the bot would reject the file
    // and, as it validates every ad file, every later command too.
    if (missingRequiredPrice(ad)) {
      return NextResponse.json({ detail: `„${String(ad.title ?? filePath)}“: Festpreis braucht einen Preis` }, { status: 400 });
    }

    // Translate API values → display text for text-based attributes
    const catData = loadCatAttrsData();
    const category = String(ad.category ?? '');
    if (catData && category && ad.special_attributes) {
      ad.special_attributes = translateAttrValues(
        ad.special_attributes as Record<string, string>,
        category,
        catData,
      );
    }

    await writeAd(resolvedPath, ad);
    // Saving shipping settings counts as the review of a "Versand prüfen" ad; other edits leave the flag alone.
    if (typeof ad.id === 'number' && ['shipping_type', 'shipping_options', 'sell_directly'].some((k) => k in updateData)) {
      await updateShippingReview(user.workspace, new Map([[ad.id, false]]));
    }

    const isNowActive = ad.active !== false;
    let newResolvedPath = resolvedPath;

    if (wasActive !== isNowActive) {
      const downloadDir = resolveDownloadDir(user.workspace);
      const adsDir = resolveAdsDir(user.workspace);
      const archiveDir = resolveArchiveDir(user.workspace);
      const adFolder = path.dirname(resolvedPath);
      const folderBaseName = path.basename(adFolder);
      const yamlBaseName = path.basename(resolvedPath);

      if (isNowActive) {
        if (adFolder.startsWith(archiveDir + path.sep)) {
          const adsArchiveDir = resolveArchiveSubDir(user.workspace, ARCHIVE_SUBDIR_ADS);
          const destDir = adFolder.startsWith(adsArchiveDir + path.sep) ? adsDir : downloadDir;
          unarchiveAdFolder(adFolder, user.workspace, adsDir, downloadDir);
          newResolvedPath = path.join(destDir, folderBaseName, yamlBaseName);
        }
      } else {
        // Reserved ads (KA "paused") are still online — deactivating them must not archive.
        const isReserved = typeof ad.id === 'number' && loadReservedIds(user.workspace).has(ad.id);
        if (!isReserved && !adFolder.startsWith(archiveDir + path.sep)) {
          const origin: ArchiveOrigin = adFolder.startsWith(adsDir + path.sep)
            ? ARCHIVE_SUBDIR_ADS
            : ARCHIVE_SUBDIR_DOWNLOADS;
          await archiveAdFolder(adFolder, user.workspace, origin);
          newResolvedPath = path.join(resolveArchiveSubDir(user.workspace, origin), folderBaseName, yamlBaseName);
        }
      }
    }

    return NextResponse.json({
      message: 'Anzeige aktualisiert',
      file: toNFC(path.relative(user.workspace, newResolvedPath)),
      data: ad,
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { filename } = await context.params;
    const filePath = filename.join('/');

    const result = await findAdByFile(filePath, user.workspace);
    if (!result) {
      return NextResponse.json({ detail: `Datei ${filePath} nicht gefunden` }, { status: 404 });
    }

    const { path: resolvedPath } = result;
    const adDir = path.dirname(resolvedPath);
    const ad = await readAd(resolvedPath);
    const adsRoot = path.join(user.workspace, 'ads');

    // Delete the ad's own referenced images, then its YAML.
    for (const match of resolveImageMatches(adDir, (ad.images as string[]) ?? [])) {
      await unlink(match);
    }
    await unlink(resolvedPath);
    await removeFromQueue(user.workspace, [toNFC(path.relative(user.workspace, resolvedPath))]);

    // Remove the per-ad folder only once it is empty — template-agnostic (honors
    // any folder_name_template), never deletes unrecognized files or the ads root.
    if (adDir !== adsRoot && existsSync(adDir) && readdirSync(adDir).length === 0) {
      await rm(adDir, { recursive: true, force: true });
    }

    return NextResponse.json({
      message: 'Anzeige gelöscht',
      file: toNFC(path.relative(user.workspace, resolvedPath)),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
