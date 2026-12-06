import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { findAdByFile, writeAd } from '@/lib/yaml/ads';
import { isValidImage, ALLOWED_IMAGE_EXTENSIONS, MAX_UPLOAD_SIZE } from '@/lib/images/upload';
import { MAX_AD_IMAGES } from '@/lib/images/formats';
import { sanitizeUploadFilename, toNFC } from '@/lib/images/normalize';
import path from 'path';
import fs from 'fs';

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const file = searchParams.get('file');
    if (!file) {
      return NextResponse.json({ detail: 'Parameter „file“ erforderlich' }, { status: 400 });
    }

    const result = findAdByFile(file, user.workspace);
    if (!result) {
      return NextResponse.json({ detail: `Anzeigendatei ${file} nicht gefunden` }, { status: 404 });
    }

    const adDir = path.dirname(result.path);
    const ad = result.ad;

    const formData = await request.formData();
    const files = formData.getAll('files');
    if (!files.length) {
      return NextResponse.json({ detail: 'Keine Dateien übermittelt' }, { status: 400 });
    }

    const uploaded: string[] = [];
    const rejected: { name: string; reason: string }[] = [];
    // Server-side backstop for the per-ad image cap (the GUI also caps, this guards direct API calls).
    // The create flow saves the ad with all image names first and uploads the files afterwards,
    // so a name already listed in ad.yaml is a refill of its own slot, never a 21st image.
    const images = (ad.images as string[]) ?? [];
    const listedNames = new Set(images.map((n) => toNFC(n)));

    for (const upload of files) {
      if (!(upload instanceof File)) continue;

      const safeName = sanitizeUploadFilename(upload.name);
      const refill = safeName ? listedNames.has(toNFC(safeName)) : false;
      if (!refill && images.length + uploaded.length >= MAX_AD_IMAGES) {
        rejected.push({ name: upload.name, reason: `Maximal ${MAX_AD_IMAGES} Bilder pro Anzeige` });
        continue;
      }

      if (!safeName) {
        rejected.push({ name: upload.name, reason: 'Dateiname enthält keine gültigen Zeichen' });
        continue;
      }

      // Only image file types may be written next to the ad (never an ad YAML, script or text file)
      if (!ALLOWED_IMAGE_EXTENSIONS.has(path.extname(safeName).toLowerCase())) {
        rejected.push({ name: upload.name, reason: 'Dateityp nicht erlaubt (nur JPG, PNG oder GIF)' });
        continue;
      }

      const content = Buffer.from(await upload.arrayBuffer());

      // Enforce size limit
      if (content.length > MAX_UPLOAD_SIZE) {
        rejected.push({ name: upload.name, reason: `Datei ist größer als ${MAX_UPLOAD_SIZE / (1024 * 1024)} MB` });
        continue;
      }

      // Validate image magic bytes
      if (!isValidImage(content)) {
        rejected.push({ name: upload.name, reason: 'Datei ist kein gültiges Bild (ungültige Bilddaten)' });
        continue;
      }

      const dest = path.join(adDir, safeName);
      fs.writeFileSync(dest, content);
      uploaded.push(safeName);
    }

    // Add uploaded filenames to ad images list if not already present.
    // NFC compare guards against NFD entries from macOS-written YAML.
    for (const name of uploaded) {
      if (!images.some(img => toNFC(img) === toNFC(name))) {
        images.push(name);
      }
    }
    ad.images = images;
    writeAd(result.path, ad);

    return NextResponse.json({ uploaded, rejected, images });
  } catch (error) {
    return handleApiError(error);
  }
}
