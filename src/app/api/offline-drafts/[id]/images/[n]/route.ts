import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/security/validation';
import { MAX_UPLOAD_SIZE } from '@/lib/images/upload';
import { getOfflineDraft, putOfflineDraftImage, readOfflineDraftImage } from '@/lib/ads/offline-drafts';

interface RouteContext {
  params: Promise<{ id: string; n: string }>;
}

function parseIndex(n: string): number {
  if (!/^\d{1,2}$/.test(n)) throw new ApiError(400, 'Ungültiger Bildindex');
  return Number(n);
}

/**
 * Service worker upload, step 2: one photo per request (raw body, replaces). Bearer only — the panel's
 * `<img>` thumbnails go through `/api/images/file` (cookie), this route serves the adopt `fetch`.
 */
export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }
    const { id, n } = await context.params;
    const index = parseIndex(n);
    const declared = Number(request.headers.get('content-length') ?? 0);
    if (declared > MAX_UPLOAD_SIZE) throw new ApiError(413, `Datei ist größer als ${MAX_UPLOAD_SIZE / (1024 * 1024)} MB`);
    const buffer = Buffer.from(await request.arrayBuffer());
    putOfflineDraftImage(user.workspace, id, index, buffer);
    return NextResponse.json({ n: index });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }
    const { id, n } = await context.params;
    const index = parseIndex(n);
    if (!getOfflineDraft(user.workspace, id)) throw new ApiError(404, 'Entwurf nicht gefunden');
    const image = readOfflineDraftImage(user.workspace, id, index);
    if (!image) throw new ApiError(404, 'Bild nicht gefunden');
    return new Response(new Uint8Array(image.buffer), {
      headers: { 'Content-Type': image.mime, 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
