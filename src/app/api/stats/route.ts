import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { getSyncState, syncLiveStatus } from '@/lib/stats/live-sync';
import { reevaluateQuota } from '@/lib/publish-throttle/runtime';
import fs from 'fs';
import path from 'path';
import { currentStats } from '@/lib/stats/current-stats';
import { dailyTotals } from '@/lib/stats/daily-totals';
import { loadStats } from '@/lib/stats/stats-fetcher';

export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);

    // Stale data starts a background refresh (the sync itself decides: interval, backoff, running job);
    // the answer below is the file as it is now, `syncing` tells the page to look again shortly.
    syncLiveStatus(user.workspace).then(() => reevaluateQuota(user.workspace)).catch(() => {});

    const filePath = path.join(user.workspace, '.ad-stats.json');
    if (!fs.existsSync(filePath)) {
      return NextResponse.json({ last_updated: null, ads: {}, daily: [], ...getSyncState(user.workspace) });
    }

    const stats = loadStats(user.workspace);

    // Current values per ad plus the per-day totals; the per-ad history itself stays on the server.
    return NextResponse.json({ last_updated: stats.last_updated, ads: currentStats(stats).ads, daily: dailyTotals(stats), ...(stats.quota ? { quota: stats.quota } : {}), ...getSyncState(user.workspace) });
  } catch (error) {
    return handleApiError(error);
  }
}
