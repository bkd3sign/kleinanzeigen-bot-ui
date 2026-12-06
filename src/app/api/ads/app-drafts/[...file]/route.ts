import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { resolveDownloadDir } from '@/lib/bot/hooks';
import { appDraftFormData, findAppDraft, retireAppDraft } from '@/lib/ads/app-drafts';
import { loadCatAttrsData, translateAttrValues } from '@/lib/ads/normalize-attributes';

interface RouteContext {
  params: Promise<{ file: string[] }>;
}

/** Prefill data for /ads/new (same contract as from-template). */
export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }
    const { file } = await context.params;
    const relFile = file.join('/');
    const { ad } = findAppDraft(user.workspace, resolveDownloadDir(user.workspace), relFile);

    const adData = appDraftFormData(ad);
    const catData = loadCatAttrsData();
    if (catData && adData.category && adData.special_attributes) {
      adData.special_attributes = translateAttrValues(
        adData.special_attributes as Record<string, string>,
        String(adData.category),
        catData,
      );
    }
    return NextResponse.json({ ad_data: adData, source_ad_file: relFile });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Discard: drop the draft locally; the folder marker keeps the bot from re-importing it. */
export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }
    const { file } = await context.params;
    const { path: draftPath } = findAppDraft(user.workspace, resolveDownloadDir(user.workspace), file.join('/'));
    retireAppDraft(draftPath, null);
    return NextResponse.json({ message: 'Entwurf verworfen' });
  } catch (error) {
    return handleApiError(error);
  }
}
