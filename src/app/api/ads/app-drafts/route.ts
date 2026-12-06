import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { resolveDownloadDir } from '@/lib/bot/hooks';
import { listAppDrafts } from '@/lib/ads/app-drafts';
import { readKaDrafts } from '@/lib/ads/ka-drafts';

/** Online drafts imported by `download --ads=drafts` that wait for takeover. */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }
    // A draft this app saved itself (ad still local, no id) must not show up here as a foreign draft to take over.
    const own = new Set(Object.values(readKaDrafts(user.workspace)).map((mark) => mark.title.trim().toLowerCase()));
    const drafts = listAppDrafts(user.workspace, resolveDownloadDir(user.workspace))
      .filter((draft) => !own.has(draft.title.trim().toLowerCase()));
    return NextResponse.json({ drafts });
  } catch (error) {
    return handleApiError(error);
  }
}
