import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { isVersionUpToDate, FALLBACK_VERSION } from '@/lib/update-check/pill-state';
import { fetchLatestGuiRelease } from '@/lib/update-check/release';

const currentVersion = process.env.NEXT_PUBLIC_APP_VERSION ?? FALLBACK_VERSION;

export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user || user.role !== 'admin') {
      return NextResponse.json({ detail: 'Administratorrechte erforderlich' }, { status: 403 });
    }

    const { latestVersion, releaseUrl } = await fetchLatestGuiRelease();

    return NextResponse.json({
      upToDate: isVersionUpToDate(currentVersion, latestVersion),
      currentVersion,
      latestVersion,
      releaseUrl,
    });
  } catch (error) {
    return handleApiError(error);
  }
}
