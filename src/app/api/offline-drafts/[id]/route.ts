import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { ApiError } from '@/lib/security/validation';
import { adDataFromDraftFields } from '@/lib/ads/offline-draft-fields';
import {
  deleteOfflineDraft,
  getOfflineDraft,
  offlineDraftMetaSchema,
  putOfflineDraftMeta,
} from '@/lib/ads/offline-drafts';

interface RouteContext {
  params: Promise<{ id: string }>;
}

/** Service worker upload, step 1: the text part (repeatable, replaces). */
export async function PUT(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }
    const { id } = await context.params;
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new ApiError(400, 'Ungültige Entwurfsdaten');
    }
    const parsed = offlineDraftMetaSchema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(400, 'Ungültige Entwurfsdaten');
    }
    putOfflineDraftMeta(user.workspace, id, parsed.data);
    // The photo slots the server holds, so the uploader sends exactly the missing ones.
    const stored = getOfflineDraft(user.workspace, id);
    return NextResponse.json({ id: id.toLowerCase(), images: stored?.images ?? [] });
  } catch (error) {
    return handleApiError(error);
  }
}

/**
 * Take-over: prefill data for /ads/new plus the photo URLs the page fetches (Bearer) as files. A draft whose photos did
 * not all arrive is refused unless `?partial=1` asks for it with the photos that are there (the user confirmed).
 */
export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }
    const { id } = await context.params;
    const draft = getOfflineDraft(user.workspace, id);
    if (!draft) throw new ApiError(404, 'Entwurf nicht gefunden');
    const partial = request.nextUrl.searchParams.get('partial') === '1';
    if (!draft.complete && !partial) throw new ApiError(409, 'Der Entwurf wird noch hochgeladen');
    const imageUrls = (draft.images ?? []).flatMap((name, n) => (name ? [`/api/offline-drafts/${draft.id}/images/${n}`] : []));
    return NextResponse.json({ ad_data: adDataFromDraftFields(draft), imageUrls });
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
    const { id } = await context.params;
    if (!deleteOfflineDraft(user.workspace, id)) throw new ApiError(404, 'Entwurf nicht gefunden');
    return NextResponse.json({ message: 'Entwurf gelöscht' });
  } catch (error) {
    return handleApiError(error);
  }
}
