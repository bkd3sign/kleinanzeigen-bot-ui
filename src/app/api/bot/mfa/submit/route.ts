import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { jobs, startJob, withUserLabel } from '@/lib/bot/jobs';
import { submitMfaCode, submitMfaToRunningBot } from '@/lib/bot/mfa-resolver';
import { killOrphanedChromium } from '@/lib/bot/browser-cleanup';
import { validateReplayCommand } from '@/lib/security/validation';
import { z } from 'zod';
import type { Job } from '@/types/bot';
import { restartPublishAfterMfa } from '@/lib/publish-throttle/enqueue';
import { readJsonBody } from '@/lib/api/request-body';
import { formatTimeBerlin } from '@/lib/format-date';

const schema = z.object({
  job_id: z.string().min(1),
  code: z.string().regex(/^\d{4,8}$/, 'Code muss 4–8 Ziffern sein'),
});

/**
 * Re-run after a successful code. Like repeat, it keeps the quota override but never the fee override: a later repeat of it asks about the fees again.
 * A publish goes back through the publish queue (its files are reserved), every other command starts directly.
 */
async function restart(job: Job, workspace: string, userId: string): Promise<Record<string, unknown>> {
  const owner = job.user_id || userId;
  if (job.command.split(/\s+/)[0] === 'publish') {
    const { started, requeued, allPublished, heldElsewhere, waitReason, nextStartAt } = await restartPublishAfterMfa(workspace, owner, job);
    // The successor owns the files from here on: the old job must never settle or requeue them again (ghost cancel).
    job.reservation_released = true;
    if (started) return { message: 'MFA erfolgreich — Befehl wird wiederholt', job: withUserLabel(started) };
    if (allPublished) return { message: 'MFA erfolgreich — alle Anzeigen sind bereits veröffentlicht, kein erneuter Lauf' };
    if (heldElsewhere) return { message: 'MFA erfolgreich — die Anzeigen laufen bereits in einem anderen Auftrag' };
    // Only a wait for the window or the quota is a plain wait; a stop or pause is „angehalten“.
    if (waitReason === 'limit' || waitReason === 'quota') {
      return { message: `MFA erfolgreich — die Anzeigen warten in der Warteschlange${nextStartAt ? ` (nächster Start ${formatTimeBerlin(nextStartAt)})` : ''}`, queued: requeued };
    }
    return { message: 'MFA erfolgreich — die Veröffentlichung ist angehalten, die Anzeigen warten in der Warteschlange', queued: requeued };
  }
  return { message: 'MFA erfolgreich — Befehl wird wiederholt', job: withUserLabel(startJob(job.command, workspace, owner, undefined, false, { files: job.files, ignoreQuota: job.ignore_quota })) };
}

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { job_id, code } = schema.parse(await readJsonBody(request));

    const job = jobs.get(job_id);
    if (!job) return NextResponse.json({ detail: 'Job nicht gefunden' }, { status: 404 });
    // Ownership guard (parity with /api/bot/resume): a job id must belong to the caller's
    // workspace — otherwise any authenticated user could drive another user's bot via a guessed id.
    if (job.workspace !== user.workspace) {
      return NextResponse.json({ detail: 'Kein Zugriff auf diesen Job' }, { status: 403 });
    }
    // The wait may have been given up meanwhile (the ads went back to the queue): a late code must not restart the run.
    if (!job.mfa_required) return NextResponse.json({ detail: 'Der Job wartet nicht mehr auf einen MFA-Code' }, { status: 409 });

    // Unlike the repeat route, a code may restart `delete --ads=online-all`: the run stopped at the login, before it deleted anything,
    // and the typed confirmation was already given for this job.
    try {
      validateReplayCommand(job.command);
    } catch {
      return NextResponse.json({ detail: 'Ungültiger Bot-Befehl' }, { status: 400 });
    }
    const workspace = job.workspace || user.workspace;

    // Primary: inject code into Chrome via CDP.
    // Works for running bot (Chrome + ainput() alive) and crashed bot (Chrome kept alive by runner).
    if (job.cdp_port) {
      const cdpResult = await submitMfaToRunningBot(job_id, code);
      if (cdpResult.success) {
        if (job.status === 'running') {
          return NextResponse.json({ message: 'MFA erfolgreich — Bot fährt fort' });
        }
        // Bot crashed — Chrome survived for code injection, now kill it and restart job. Like repeat, the restart
        // keeps the quota override but never the fee override: a later repeat of it asks about the fees again.
        await killOrphanedChromium(workspace);
        return NextResponse.json(await restart(job, workspace, user.id));
      }
      // CDP failed (Chrome died) — fall through to legacy prepare flow
    }

    // Fallback: use separately prepared MFA session (requires prior prepareMfaSession call)
    const result = await submitMfaCode(job_id, code);
    if (!result.success) return NextResponse.json({ detail: result.error }, { status: 422 });

    job.mfa_required = false;
    return NextResponse.json(await restart(job, workspace, user.id));
  } catch (error) {
    return handleApiError(error);
  }
}
