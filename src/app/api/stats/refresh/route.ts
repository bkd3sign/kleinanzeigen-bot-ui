import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { statsRefreshLimiter } from '@/lib/auth/rate-limiter';
import { getSyncState, syncLiveStatus } from '@/lib/stats/live-sync';
import { reevaluateQuota } from '@/lib/publish-throttle/runtime';
import { loadStats } from '@/lib/stats/stats-fetcher';

/** Explicit „Aktualisieren“: one real sync now, answered with its outcome and the resulting state. */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    statsRefreshLimiter.check(user.workspace); // per workspace: the only guard of the explicit refresh (a sync never pauses it)

    const outcome = await syncLiveStatus(user.workspace, { force: true });
    await reevaluateQuota(user.workspace);
    return NextResponse.json({
      outcome,
      last_updated: loadStats(user.workspace).last_updated || null,
      ...getSyncState(user.workspace),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
