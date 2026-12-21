import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { chainHistory } from '@/lib/store/views/ad-stats';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ adId: string }> },
) {
  try {
    const user = await getCurrentUser(request);

    const { adId } = await params;
    const stats = loadStats(user.workspace);
    const record = Object.hasOwn(stats.ads, adId) ? stats.ads[adId] : undefined;

    if (!record) {
      return NextResponse.json({ detail: 'Keine Statistik für diese Anzeige' }, { status: 404 });
    }

    // The history follows the ad over its reposts; `reposts` are the days it was published again.
    return NextResponse.json({ current: record.current, ...chainHistory(user.workspace, adId) });
  } catch (error) {
    return handleApiError(error);
  }
}
