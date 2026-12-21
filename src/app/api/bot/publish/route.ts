import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { publishOptionsSchema } from '@/validation/schemas';
import { getCurrentUser } from '@/lib/auth/middleware';
import { submitPublish, submitResponseBody } from '@/lib/publish-throttle/enqueue';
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
    // One scan serves the file check, the gate and the queue.
    const listed = buildAdList(user.workspace, { migrate: false }).ads;
    const runFiles = files ? validatePublishFiles(user.workspace, files, listed) : undefined;

    // One enforcement point for every entry point (form, bulk, menu, bot page, repeat, scheduler): the GUI dialogs
    // only explain it. `force` is the bot's `--ads=all`, whatever `ads` says.
    const gate = await publishGate(
      user.workspace, { ads: force ? 'all' : validatedAds, files: runFiles }, { fees: ignore_fees, quota: ignore_quota }, listed,
      () => mayCallKleinanzeigen(user.id),
    );
    if ('stop' in gate) return gate.stop;

    const result = await submitPublish(
      user.workspace, user.id, { ads: force ? 'all' : validatedAds, files: runFiles },
      {
        feesConfirmed: gate.overrode.fees, source: 'manual', keepOld: keep_old, verbose, log: gate.log,
        // Stored for repeat only when the gate really let a stop through (a moot override must not carry over).
        ignoreQuota: gate.overrode.quota || undefined, listed,
      },
    );
    return NextResponse.json(submitResponseBody(result));
  } catch (error) {
    return handleApiError(error);
  }
}
