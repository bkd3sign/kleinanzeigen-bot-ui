import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { currentRetention } from '@/lib/store/retention-all';
import { clearHistory } from '@/lib/store/history';
import { cachedSize, isMeasuring, measurementFailed, refreshSize } from '@/lib/store/workspace-size';
import { clearHistorySchema } from '@/validation/schemas';

const postSchema = z.object({ action: z.literal('refresh') });

/** Size of the caller's own workspace by category and the retention periods; the walk runs in the background. */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    const size = cachedSize(user.workspace);
    const failed = measurementFailed(user.workspace);
    if (!size && !isMeasuring(user.workspace) && !failed) void refreshSize(user.workspace);
    return NextResponse.json({ size, measuring: isMeasuring(user.workspace), failed, retention: currentRetention() });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Refresh: measure the caller's workspace again in the background. */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    postSchema.parse(await request.json().catch(() => null));
    void refreshSize(user.workspace);
    return NextResponse.json({ measuring: true }, { status: 202 });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Delete the caller's own history; nothing else, never another user's. */
export async function DELETE(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    clearHistorySchema.parse(await request.json().catch(() => null));
    await clearHistory(user.workspace);
    void refreshSize(user.workspace);
    return NextResponse.json({ cleared: true });
  } catch (error) {
    return handleApiError(error);
  }
}
