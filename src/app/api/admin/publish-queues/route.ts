import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { handleApiError } from '@/lib/api/error-handler';
import { readJsonBody } from '@/lib/api/request-body';
import { getCurrentUser, requireAdmin } from '@/lib/auth/middleware';
import { queueWorkspaces, ownerOf } from '@/lib/publish-throttle/accounts';
import { windowUse } from '@/lib/publish-throttle/plan';
import { resolveWorkspace } from '@/lib/publish-throttle/api';
import { jobs } from '@/lib/bot/jobs';
import type { RunState } from '@/types/publish-queue';
import { previewQueues } from '@/lib/publish-throttle/preview';
import { readPublishLimit } from '@/lib/publish-throttle/settings';
import { readPublishLog, readQueue } from '@/lib/publish-throttle/store';
import { generalQuotaSnapshot } from '@/lib/stats/quota';
import { liftAllCaptchaStops, pauseAllQueues, releaseNow, resumeAccountAsAdmin, resumeAdminPause } from '@/lib/publish-throttle/runtime';
import { loadUsers } from '@/lib/yaml/users';

const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('pause-all') }),
  z.object({ action: z.literal('resume-all') }),
  z.object({ action: z.literal('resume'), workspace: z.string().min(1, 'Konto fehlt') }),
]);

type Row = { user: string; run_state?: RunState; next_start_at?: string };

/** Accounts that are on now (running or in the bot queue) first, then by earliest next start, then those without a start; name breaks ties. */
function byActivity(a: Row, b: Row): number {
  const rank = (row: Row) => (row.run_state === 'running' || row.run_state === 'queued' ? 0 : row.next_start_at ? 1 : 2);
  return rank(a) - rank(b)
    || (a.next_start_at ?? '').localeCompare(b.next_start_at ?? '')
    || a.user.localeCompare(b.user, 'de');
}

/** What the account's publish jobs do right now: a code wait outranks a run, a run outranks a job still waiting in the bot queue. */
function runStateOf(workspace: string): RunState | undefined {
  let state: RunState | undefined;
  for (const job of jobs.values()) {
    if (job.workspace !== workspace || job.command.split(/\s+/)[0] !== 'publish') continue;
    if (job.status === 'mfa_required' && job.mfa_required === true) return 'mfa';
    if (job.status === 'running' || job.status === 'waiting_for_user') state = 'running';
    else if (job.status === 'queued') state ??= 'queued';
  }
  return state;
}

/**
 * Every account with waiting ads, a stop, a reserved batch or known quota numbers, plus the window the limit counts in; only counts and times,
 * never ad titles or files.
 */
export async function GET(request: NextRequest) {
  try {
    const admin = await getCurrentUser(request);
    requireAdmin(admin);
    const users = loadUsers()?.users ?? [];
    const now = new Date();
    const settings = readPublishLimit();
    const previews = previewQueues(admin.workspace, now);
    const log = readPublishLog();
    const workspaces = queueWorkspaces(admin.workspace);
    const reservedBy = new Map(workspaces.map((ws) => [ws, readQueue(ws).reserved.length]));
    const accounts = workspaces.flatMap((workspace) => {
      const preview = previews.get(workspace);
      // Numbers only while fresh; the snapshot is null for unknown or stale ones.
      const snapshot = generalQuotaSnapshot(workspace);
      if (!preview && !snapshot) return [];
      const reserved = reservedBy.get(workspace) ?? 0;
      const owner = users.find((u) => u.id === ownerOf(workspace));
      const use = windowUse(settings, now, log, reserved, workspace);
      const runState = runStateOf(workspace);
      return [{
        user_id: owner?.id ?? null,
        user: owner ? owner.display_name || owner.email : 'Standard',
        waiting: preview?.waiting ?? 0,
        ...(use ? { window_used: use.used } : {}),
        running_count: reserved,
        ...(runState ? { run_state: runState } : {}),
        ...(preview?.nextStartAt ? { next_start_at: preview.nextStartAt } : {}),
        ...(preview?.stop ? { stop: preview.stop.reason, ...(preview.stop.detail ? { stop_detail: preview.stop.detail } : {}) } : {}),
        ...(preview?.adminPaused ? { admin_paused: true } : {}),
        ...(preview?.autoResumeAt ? { captcha_resume_at: preview.autoResumeAt } : {}),
        ...(snapshot ? { quota: { used: snapshot.used, limit: snapshot.limit } } : {}),
      }];
    });
    accounts.sort(byActivity);
    // The shared budget counts every account's reserved files, like the planner.
    const shared = settings.scope === 'shared' ? windowUse(settings, now, log, [...reservedBy.values()].reduce((sum, n) => sum + n, 0)) : null;
    return NextResponse.json({
      accounts,
      scope: settings.scope,
      per_window: settings.perWindow,
      window_hours: settings.windowHours,
      ...(shared ? { window: { used: shared.used, limit: shared.limit, ...(shared.freeAt ? { free_at: shared.freeAt } : {}) } } : {}),
    });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const admin = await getCurrentUser(request);
    requireAdmin(admin);
    const body = bodySchema.parse(await readJsonBody(request));
    if (body.action === 'pause-all') return NextResponse.json({ ok: true, paused: await pauseAllQueues() });
    // The admin pause ends only here: a user's resume and a lifted captcha leave it alone.
    if (body.action === 'resume-all') {
      await resumeAdminPause();
      await liftAllCaptchaStops();
      await releaseNow('resume');
      return NextResponse.json({ ok: true });
    }
    const workspace = resolveWorkspace(admin, body.workspace);
    await resumeAccountAsAdmin(workspace);
    await resumeAdminPause(workspace);
    await releaseNow('resume', workspace);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleApiError(error);
  }
}
