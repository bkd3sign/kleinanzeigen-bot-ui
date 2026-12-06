import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { findAdByFile, writeAd } from '@/lib/yaml/ads';
import { toNFC } from '@/lib/images/normalize';
import path from 'path';
import { mkdir, copyFile } from 'fs/promises';
import { existsSync } from 'fs';
import { resolveImageMatches } from '@/lib/images/resolve';
import { stripBotManagedFields } from '@/lib/ads/bot-managed-fields';

interface RouteContext {
  params: Promise<{ filename: string[] }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { filename } = await context.params;
    const filePath = filename.join('/');
    const ws = user.workspace;

    const result = await findAdByFile(filePath, ws);
    if (!result) {
      return NextResponse.json({ detail: `Anzeigendatei ${filePath} nicht gefunden` }, { status: 404 });
    }

    const { path: srcPath, ad } = result;

    // Remove bot-managed fields
    const newAd = stripBotManagedFields(ad);
    newAd.title = `Kopie von ${(ad.title as string) ?? 'Anzeige'}`;

    // Generate unique directory + filename
    let slug = (newAd.title as string)
      .toLowerCase()
      .replace(/ /g, '_')
      .replace(/[–—]/g, '')
      .slice(0, 60);
    slug = slug.replace(/[^a-z0-9_]/g, '');

    const baseName = `ad_${slug}`;
    const adsDir = path.join(ws, 'ads');
    let destDir = path.join(adsDir, baseName);
    let counter = 1;
    while (existsSync(destDir)) {
      destDir = path.join(adsDir, `${baseName}_${counter}`);
      counter++;
    }
    await mkdir(destDir, { recursive: true });
    const dest = path.join(destDir, `${path.basename(destDir)}.yaml`);

    // Copy images from source to new directory
    const srcDir = path.dirname(srcPath);
    const copiedImages: string[] = [];
    for (const match of resolveImageMatches(srcDir, (ad.images as string[]) ?? [])) {
      const name = path.basename(match);
      await copyFile(match, path.join(destDir, name));
      copiedImages.push(name);
    }
    if (copiedImages.length > 0) {
      newAd.images = copiedImages;
    }

    await writeAd(dest, newAd);
    return NextResponse.json({
      message: 'Anzeige dupliziert',
      file: toNFC(path.relative(ws, dest)),
      data: newAd,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
