import { NextRequest, NextResponse } from 'next/server';
import { handleApiError } from '@/lib/api/error-handler';
import { getCurrentUser } from '@/lib/auth/middleware';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { dueReminders, prunePendingReplacements, readPendingReplacements, savePrunedReplacements, type KnownKaAds } from '@/lib/bot/retained-old-ads';

/** Old ad copies of the caller's republishes that are still online although their replacement is active now. */
export async function GET(request: NextRequest) {
  try {
    const user = await getCurrentUser(request);
    if (!user) {
      return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    }

    const pending = readPendingReplacements(user.workspace);
    if (pending.length === 0) return NextResponse.json({ reminders: [] });
    const stats = loadStats(user.workspace);
    const known: KnownKaAds = {
      syncedAt: stats.last_updated || null,
      ads: Object.fromEntries(Object.entries(stats.ads ?? {}).map(([id, record]) => [id, { state: record.current?.state ?? '', url: record.current?.url }])),
    };
    const kept = prunePendingReplacements(pending, known);
    await savePrunedReplacements(user.workspace, pending, kept);
    return NextResponse.json({ reminders: dueReminders(kept, known) });
  } catch (error) {
    return handleApiError(error);
  }
}
