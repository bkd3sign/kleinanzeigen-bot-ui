import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { deleteOnlineAllSchema } from '@/validation/schemas';
import { startJob, withUserLabel } from '@/lib/bot/jobs';
import { buildFlags } from '@/lib/bot/flags';
import { getInstalledBotFeatures } from '@/lib/bot/compatibility';
import { dropQueuedOnlineAds } from '@/lib/publish-throttle/on-delete';

/** Delete every ad the caller's Kleinanzeigen account lists online, local files or not; needs the typed phrase. */
export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const parsed = deleteOnlineAllSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ detail: parsed.error.issues[0]?.message ?? 'Ungültige Eingabe' }, { status: 400 });
    }

    // An older bot would read online-all as an ad id: refuse before a job is queued.
    if ((await getInstalledBotFeatures())?.includes('delete-online-all') === false) {
      return NextResponse.json({
        detail: 'Die installierte Bot-Version kann noch nicht alle Online-Anzeigen löschen – der Bot muss aktualisiert werden (Admin: Über → Bot aktualisieren).',
      }, { status: 409 });
    }

    const job = startJob(`delete ${buildFlags({ ads: 'online-all', verbose: parsed.data.verbose })}`.trim(), user.workspace, user.id);
    await dropQueuedOnlineAds(user.workspace, 'all');
    return NextResponse.json(withUserLabel(job));
  } catch (error) {
    return handleApiError(error);
  }
}
