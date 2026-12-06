import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getUserFromToken } from '@/lib/auth/middleware';
import { ACCESS_COOKIE } from '@/lib/auth/cookies';
import { validatePathWithin } from '@/lib/security/validation';
import { ALLOWED_IMAGE_EXTENSIONS } from '@/lib/images/upload';
import { toNFC } from '@/lib/images/normalize';
import { getThumbnail, isThumbWidth, type ThumbWidth } from '@/lib/images/thumbnails';
import { resolveExistingPath } from '@/lib/fs/resolve-path';
import { readFile, stat } from 'fs';
import { promisify } from 'util';
import path from 'path';

const readFileAsync = promisify(readFile);
const statAsync = promisify(stat);

const MIME_MAP: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
};

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const file = searchParams.get('file');
    const name = searchParams.get('name');

    if (!file || !name) {
      return NextResponse.json({ detail: 'Parameter „file“ und „name“ erforderlich' }, { status: 400 });
    }

    // Authenticate via httpOnly access cookie (sent automatically by browser with <img> requests)
    // or Authorization header (for direct API clients)
    const jwtToken =
      request.cookies.get(ACCESS_COOKIE)?.value ??
      request.headers.get('authorization')?.slice(7) ??
      null;

    if (!jwtToken) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    // Live-user validation (existence + token_version) instead of trusting JWT claims
    const ws = getUserFromToken(jwtToken).workspace;

    // Thumbnail width: validated only after authentication
    const wParam = searchParams.get('w');
    let width: ThumbWidth | null = null;
    if (wParam !== null) {
      const requested = Number(wParam);
      if (!isThumbWidth(requested)) {
        return NextResponse.json({ detail: '„w“ muss 160, 320 oder 640 sein' }, { status: 400 });
      }
      width = requested;
    }

    // Derive adDir from the relative file path — no YAML parse needed
    const normalizedFile = toNFC(file);
    const nfcName = toNFC(name);
    const adDir = path.join(ws, path.dirname(normalizedFile));
    validatePathWithin(adDir, ws);

    const imagePath = path.join(adDir, nfcName);
    validatePathWithin(imagePath, adDir);

    const ext = path.extname(nfcName).toLowerCase();
    if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
      return NextResponse.json({ detail: `Bild ${nfcName} nicht gefunden` }, { status: 404 });
    }

    const resolvedPath = resolveExistingPath(imagePath);
    if (!resolvedPath) {
      return NextResponse.json({ detail: `Bild ${nfcName} nicht gefunden` }, { status: 404 });
    }

    // ETag from mtime+size — enables 304 on repeat visits (thumbnails: per width; GIFs are never resized, so never per width)
    const fileStat = await statAsync(resolvedPath);
    const baseTag = `${fileStat.mtimeMs.toString(36)}-${fileStat.size.toString(36)}`;
    let etag = `"${baseTag}${width && ext !== '.gif' ? `-w${width}` : ''}"`;

    if (request.headers.get('if-none-match') === etag) {
      return new Response(null, { status: 304 });
    }

    let filePath = resolvedPath;
    let contentType = MIME_MAP[ext] ?? 'application/octet-stream';
    let cacheControl = 'private, max-age=3600';
    if (width !== null) {
      // Only after the auth + workspace checks above; cache lives in the user's workspace.
      const thumb = await getThumbnail(ws, resolvedPath, width);
      if (thumb.path !== resolvedPath) {
        filePath = thumb.path;
        contentType = thumb.mime;
        cacheControl = 'private, max-age=86400';
      } else {
        // Fallback to the original (generation failed, or a GIF): never under the thumbnail ETag or the
        // long cache time, so a later successful thumbnail replaces it on the next request.
        etag = `"${baseTag}"`;
      }
    }

    const content = await readFileAsync(filePath);

    return new Response(content, {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': cacheControl,
        'ETag': etag,
        'Last-Modified': new Date(fileStat.mtimeMs).toUTCString(),
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
