import { handleApiError } from '@/lib/api/error-handler';
import { NextRequest, NextResponse } from 'next/server';
import { downloadOptionsSchema } from '@/validation/schemas';
import { getCurrentUser } from '@/lib/auth/middleware';
import { startJob, withUserLabel } from '@/lib/bot/jobs';
import { buildFlags } from '@/lib/bot/flags';
import { validateAdsParam, ApiError } from '@/lib/security/validation';
import { getInstalledBotFeatures } from '@/lib/bot/compatibility';

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = downloadOptionsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' },
        { status: 400 },
      );
    }

    const { ads, verbose } = parsed.data;
    const validatedAds = validateAdsParam(ads, new Set(['all', 'new', 'drafts']));
    // drafts: an older bot would reject the selector — fail before queueing a job.
    if (validatedAds === 'drafts' && (await getInstalledBotFeatures())?.includes('download-drafts') === false) {
      throw new ApiError(400, 'Die installierte Bot-Version kann noch keine Online-Entwürfe laden – der Bot muss aktualisiert werden (Admin: Über → Bot aktualisieren).');
    }

    const flags = buildFlags({ ads: validatedAds, verbose });
    const job = startJob(`download ${flags}`.trim(), user.workspace, user.id);
    return NextResponse.json(withUserLabel(job));
  } catch (error) {
    return handleApiError(error);
  }
}
