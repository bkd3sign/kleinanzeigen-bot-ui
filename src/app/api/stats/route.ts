import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { getSyncState, syncLiveStatus } from '@/lib/stats/live-sync';
import { reevaluateQuota } from '@/lib/publish-throttle/runtime';
import { currentStats } from '@/lib/stats/current-stats';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { hasStats } from '@/lib/store/views/ad-stats';

export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);

    // Stale data starts a background refresh (the sync itself decides: interval, backoff, running job);
    // the answer below is the file as it is now, `syncing` tells the page to look again shortly.
    syncLiveStatus(user.workspace).then(() => reevaluateQuota(user.workspace)).catch(() => {});

    if (!hasStats(user.workspace)) {
      return NextResponse.json({ last_updated: null, ads: {}, ...getSyncState(user.workspace) });
    }

    const stats = loadStats(user.workspace);

    // Current values per ad; the per-ad history and the per-day totals are served by /api/data/ad-stats.
    return NextResponse.json({ last_updated: stats.last_updated, ads: currentStats(stats).ads, ...(stats.quota ? { quota: stats.quota } : {}), ...getSyncState(user.workspace) });
  } catch (error) {
    return handleApiError(error);
  }
}
