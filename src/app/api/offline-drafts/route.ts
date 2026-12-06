import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { listOfflineDrafts } from '@/lib/ads/offline-drafts';

/** Drafts that arrived from devices (offline capture); incomplete ones carry `complete: false`. */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }
    return NextResponse.json({ drafts: listOfflineDrafts(user.workspace) });
  } catch (error) {
    return handleApiError(error);
  }
}
