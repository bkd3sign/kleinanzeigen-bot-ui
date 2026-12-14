import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { statsRefreshLimiter } from '@/lib/auth/rate-limiter';
import { checkQuotaNow } from '@/lib/publish-throttle/runtime';
import { readQueue } from '@/lib/publish-throttle/store';

/** check-now: the user's own forced quota check; lifts a quota stop when the fresh numbers allow it. */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    statsRefreshLimiter.check(user.workspace); // the forced check skips every sync backoff: this is its only guard, shared with refresh
    const numbers = await checkQuotaNow(user.workspace, { force: true });
    return NextResponse.json({
      ok: true,
      used: numbers.used,
      limit: numbers.limit,
      percent: numbers.quotaPercent,
      checked_at: numbers.checkedAt ?? null,
      quota_stop: readQueue(user.workspace).stop?.reason === 'quota',
    });
  } catch (error) {
    return handleApiError(error);
  }
}
