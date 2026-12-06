import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { publishOptionsSchema } from '@/validation/schemas';
import { getCurrentUser } from '@/lib/auth/middleware';
import { startJob, withUserLabel } from '@/lib/bot/jobs';
import { buildFlags } from '@/lib/bot/flags';
import { ApiError, validateAdsParam } from '@/lib/security/validation';
import { validatePublishFiles } from '@/lib/bot/publish-files';
import { publishGate } from '@/lib/bot/publish-gate';
import { mayCallKleinanzeigen } from '@/lib/auth/rate-limiter';
import { buildAdList } from '@/lib/ads/ad-list';

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = publishOptionsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' },
        { status: 400 },
      );
    }

    const { ads, force, keep_old, verbose, files, ignore_quota, ignore_fees } = parsed.data;
    const validatedAds = validateAdsParam(ads, new Set(['all', 'due', 'new', 'changed']));
    // A partial publish is `--ads=new` on exactly the chosen files: only never-published ads can be chosen.
    if (files && validatedAds !== 'new') throw new ApiError(400, 'Einzelne Anzeigen lassen sich nur mit ads=new veröffentlichen');
    // Files are validated against the ad list; without them the gate reads the list itself.
    const listed = files ? buildAdList(user.workspace, { migrate: false }).ads : undefined;
    const runFiles = files ? validatePublishFiles(user.workspace, files, listed) : undefined;

    // One enforcement point for every entry point (form, bulk, menu, bot page, repeat, scheduler): the GUI dialogs
    // only explain it. `force` is the bot's `--ads=all`, whatever `ads` says.
    const gate = await publishGate(
      user.workspace, { ads: force ? 'all' : validatedAds, files: runFiles }, { fees: ignore_fees, quota: ignore_quota }, listed,
      () => mayCallKleinanzeigen(user.id),
    );
    if ('stop' in gate) return gate.stop;

    const flags = buildFlags({
      ads: validatedAds,
      force,
      keepOld: keep_old,
      verbose,
    });
    // Stored for „Wiederholen“ only when the gate really let a stop through (a moot override must not carry over).
    const job = startJob(`publish ${flags}`.trim(), user.workspace, user.id, undefined, false, {
      files: runFiles, log: gate.log, ignoreQuota: gate.overrode.quota || undefined,
    });
    return NextResponse.json(withUserLabel(job));
  } catch (error) {
    return handleApiError(error);
  }
}
