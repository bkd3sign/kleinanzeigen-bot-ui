import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { findAdByFile, writeAd } from '@/lib/yaml/ads';
import { validatePathWithin } from '@/lib/security/validation';
import { toNFC } from '@/lib/images/normalize';
import { ALLOWED_IMAGE_EXTENSIONS } from '@/lib/images/formats';
import { resolveExistingPath } from '@/lib/fs/resolve-path';
import path from 'path';
import fs from 'fs';

export async function DELETE(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const file = searchParams.get('file');
    const name = searchParams.get('name');

    if (!file || !name) {
      return NextResponse.json({ detail: 'Parameter „file“ und „name“ erforderlich' }, { status: 400 });
    }

    const result = findAdByFile(file, user.workspace);
    if (!result) {
      return NextResponse.json({ detail: `Anzeigendatei ${file} nicht gefunden` }, { status: 404 });
    }

    const nfcName = toNFC(name);
    const adDir = path.dirname(result.path);
    const imagePath = path.join(adDir, nfcName);

    // Security: prevent directory traversal
    validatePathWithin(imagePath, adDir);

    // Only image files are ever unlinked (never an ad YAML or other file next to it). An entry of the
    // ad's own image list with another extension is just dropped from the list.
    const isImageFile = ALLOWED_IMAGE_EXTENSIONS.has(path.extname(nfcName).toLowerCase());
    const listed = ((result.ad.images as string[]) ?? []).some((img) => toNFC(img) === nfcName);
    if (!isImageFile && !listed) {
      return NextResponse.json({ detail: 'Nur Bilddateien können gelöscht werden' }, { status: 400 });
    }

    // Delete file if it exists — try both NFC and NFD on disk
    const resolvedPath = isImageFile ? resolveExistingPath(imagePath) : null;
    if (resolvedPath) {
      fs.unlinkSync(resolvedPath);
    }

    // NFC compare guards against NFD entries from macOS-written YAML
    const ad = result.ad;
    const images = ((ad.images as string[]) ?? []).filter((img) => toNFC(img) !== toNFC(nfcName));
    ad.images = images;
    writeAd(result.path, ad);

    return NextResponse.json({ deleted: nfcName, images });
  } catch (error) {
    return handleApiError(error);
  }
}
