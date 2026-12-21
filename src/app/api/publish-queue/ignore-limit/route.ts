import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/api/error-handler';
import { captchaHolds, readOptionalJson, requireAdminUser, resolveWorkspace } from '@/lib/publish-throttle/api';
import { readPublishLimit } from '@/lib/publish-throttle/settings';
import { releaseNow } from '@/lib/publish-throttle/runtime';
import { readQueue } from '@/lib/publish-throttle/store';

const bodySchema = z.object({ workspace: z.string().min(1).optional() });

/** Admin: starts waiting ads regardless of the time window; the quota and every stop except the window still apply. */
export async function POST(request: NextRequest) {
  try {
    const user = await requireAdminUser(request);
    const { workspace: requested } = bodySchema.parse(await readOptionalJson(request));
    const workspace = resolveWorkspace(user, requested);
    // A captcha stop only holds while the protection is on; a hand-edited disabled config must not block.
    if (readPublishLimit().enabled && captchaHolds(workspace)) {
      const message = 'Captcha-Stopp zuerst fortsetzen';
      return NextResponse.json({ error: message, detail: message }, { status: 409 });
    }
    const released = (await releaseNow('ignore-limit', workspace)).get(workspace);
    const started = released && released.jobs.length > 0 ? released.release.files.length : 0;
    return NextResponse.json({ ok: true, started, waiting: readQueue(workspace).entries.length });
  } catch (error) {
    return handleApiError(error);
  }
}
