import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { jobs, startJob, withUserLabel } from '@/lib/bot/jobs';
import { readMergedConfig } from '@/lib/yaml/config';
import { resolveBrowserMode, canRunVisible } from '@/lib/bot/browser-mode';
import { parseBotUpdateCommand, startBotUpdateJob } from '@/lib/bot/bot-update';
import { validateReplayCommand, ApiError } from '@/lib/security/validation';
import { publishGate } from '@/lib/bot/publish-gate';
import { mayCallKleinanzeigen } from '@/lib/auth/rate-limiter';
import { buildAdList } from '@/lib/ads/ad-list';
import { draftRunFiles, validateRepeatFiles } from '@/lib/bot/publish-files';
import { adsSelectorOfCommand, isRepeatable } from '@/lib/bot/ads-selector';
import { z } from 'zod';

const repeatBodySchema = z.object({ ignore_quota: z.boolean().default(false), ignore_fees: z.boolean().default(false) });

interface RouteContext {
  params: Promise<{ jobId: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const { jobId } = await context.params;
    const originalJob = jobs.get(jobId);

    if (!originalJob) {
      return NextResponse.json({ detail: 'Auftrag nicht gefunden' }, { status: 404 });
    }

    // Non-admin can only repeat their OWN jobs (parity with cancel/GET) — without this a guessed
    // job id would let any authenticated user re-run another user's (possibly destructive) command.
    if (user.role !== 'admin' && originalJob.user_id !== user.id) {
      return NextResponse.json({ detail: 'Keine Berechtigung' }, { status: 403 });
    }

    // Re-run the same command in the original job's workspace
    const workspace = originalJob.workspace || user.workspace;
    const userId = originalJob.user_id || user.id;
    // A bot update job is not a bot CLI command: re-run the updater (admin-only, like the route).
    const update = parseBotUpdateCommand(originalJob.command);
    if (update) {
      if (user.role !== 'admin') return NextResponse.json({ detail: 'Administratorrechte erforderlich' }, { status: 403 });
      const { job } = startBotUpdateJob(update.channel, { userId, workspace }, { label: update.label, cleanProfile: !update.label });
      return NextResponse.json(withUserLabel(job));
    }
    // Replayed commands go through the same flag allowlist as schedules
    try {
      validateReplayCommand(originalJob.command);
    } catch {
      throw new ApiError(400, 'Ungültiger Bot-Befehl');
    }
    // Deleting every online ad needs the typed phrase again: it starts only from the profile's danger zone (a login-wall stop excepted).
    if (!isRepeatable(originalJob)) {
      throw new ApiError(400, 'Alle Online-Anzeigen löschen lässt sich nicht wiederholen – bitte erneut über Profil → Gefahrenzone starten.');
    }
    // Retry after a login wall: run in a visible browser so the user can sign in live. Only when
    // the workspace isn't strict-headless (no visible fallback there) and a visible browser can be
    // shown (desktop display or installed VNC stack) — otherwise the run would fail to start.
    const forceVisible = originalJob.status === 'login_required'
      && resolveBrowserMode(readMergedConfig(workspace)) !== 'headless'
      && canRunVisible();
    // Repeating a publish runs the same fee and quota stops as the publish route; `ignore_quota` / `ignore_fees` are the dialogs' overrides.
    // The quota override is kept from the original job and stored only when the gate let it through; the fee override is never stored.
    // A partial publish keeps its chosen files, re-checked like a new request.
    let log: string[] | undefined;
    let files = originalJob.files;
    let overrode = { fees: false, quota: false };
    if (originalJob.command.split(/\s+/)[0] === 'publish') {
      const body = repeatBodySchema.safeParse(await request.json().catch(() => ({})));
      const consent = {
        fees: body.success && body.data.ignore_fees,
        quota: (body.success && body.data.ignore_quota) || originalJob.ignore_quota === true,
      };
      const selector = adsSelectorOfCommand(originalJob.command);
      const listed = files ? buildAdList(workspace, { migrate: false }).ads : undefined;
      if (files) files = validateRepeatFiles(workspace, files, selector, listed);
      const gate = await publishGate(workspace, { ads: selector, files }, consent, listed, () => mayCallKleinanzeigen(user.id));
      if ('stop' in gate) return gate.stop;
      log = gate.log;
      overrode = gate.overrode;
    }
    // A repeated draft run keeps its chosen files (or all new ads); ads that got an id or already lie as a draft on Kleinanzeigen drop out.
    if (originalJob.command.split(/\s+/)[0] === 'draft') files = draftRunFiles(workspace, files);
    const newJob = startJob(originalJob.command, workspace, userId, undefined, forceVisible, {
      files, log, ignoreQuota: overrode.quota || undefined,
    });
    return NextResponse.json(withUserLabel(newJob));
  } catch (error) {
    return handleApiError(error);
  }
}
