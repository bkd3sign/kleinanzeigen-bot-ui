import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { toNFC } from '@/lib/images/normalize';
import { getCurrentUser } from '@/lib/auth/middleware';
import { buildAdList } from '@/lib/ads/ad-list';
import { previewQueue } from '@/lib/publish-throttle/preview';
import { cachedQuota } from '@/lib/publish-throttle/quota-brake';
import { readPublishLimit } from '@/lib/publish-throttle/settings';
import { loadUsers } from '@/lib/yaml/users';
import { readQueue, removeFromQueue } from '@/lib/publish-throttle/store';

/** The own publish queue: what waits, why, and when the next batch starts. */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    // The ads are read once for both the plan and the quota numbers, and only while something is queued or stopped.
    const own = readQueue(user.workspace);
    const listed = own.entries.length > 0 || own.reserved.length > 0 || own.stop || own.adminPaused || own.captchaHold ? buildAdList(user.workspace, { migrate: false }).ads : undefined;
    const preview = previewQueue(user.workspace, new Date(), listed);
    // Numbers of the general quota, read only while a notice shows (the quota stop text and the start-all-now confirmation use them). Null while unknown.
    const quota = preview.stop || preview.waiting > 0 ? cachedQuota(user.workspace, listed) : null;
    const limit = readPublishLimit();
    return NextResponse.json({
      enabled: limit.enabled,
      waiting: preview.waiting,
      ...(preview.nextStartAt ? { next_start_at: preview.nextStartAt } : {}),
      ...(preview.waitReason ? { wait_reason: preview.waitReason } : {}),
      ...(preview.stop ? { stop: preview.stop } : {}),
      ...(preview.autoResumeAt ? { auto_resume_at: preview.autoResumeAt } : {}),
      ...(preview.adminPaused ? { admin_paused: preview.adminPaused, accounts: Math.max(1, loadUsers()?.users.length ?? 1) } : {}),
      quota: quota && { used: quota.used, limit: quota.limit, free: quota.freeQuota, checked_at: quota.checkedAt ?? null, resume_at_percent: limit.resumeAtPercent },
      entries: preview.entries.map((e) => ({ file: toNFC(e.file), ...(e.startAt ? { start_at: e.startAt } : {}) })),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

/** Empties the waiting list. Files of a running batch are reserved, not waiting, and stay. */
export async function DELETE(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    const removed = await removeFromQueue(user.workspace, readQueue(user.workspace).entries.map((e) => e.file));
    return NextResponse.json({ ok: true, removed });
  } catch (error) {
    return handleApiError(error);
  }
}
