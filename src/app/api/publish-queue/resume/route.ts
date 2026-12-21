import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { readOptionalJson, resolveWorkspace } from '@/lib/publish-throttle/api';
import { previewQueue } from '@/lib/publish-throttle/preview';
import { releaseNow, resumeAccount } from '@/lib/publish-throttle/runtime';

const bodySchema = z.object({ workspace: z.string().min(1).optional() });

/** resume: lifts the captcha, cancelled and failed stops (never the quota stop); the window and the quota still apply to what starts. */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    const { workspace: requested } = bodySchema.parse(await readOptionalJson(request));
    const workspace = resolveWorkspace(user, requested);
    await resumeAccount(workspace);
    const released = (await releaseNow('resume', workspace)).get(workspace);
    const started = released && released.jobs.length > 0 ? released.release.files.length : 0;
    const next = previewQueue(workspace).nextStartAt;
    return NextResponse.json({ ok: true, started, ...(next ? { next_start_at: next } : {}) });
  } catch (error) {
    return handleApiError(error);
  }
}
