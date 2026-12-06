import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/middleware';
import { handleApiError } from '@/lib/api/error-handler';
import { buildAdList } from '@/lib/ads/ad-list';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { isOnlineOnKA } from '@/lib/ads/status';
import { feeNoticesOf } from '@/lib/ka/fee-check';
import { currentStats } from '@/lib/stats/current-stats';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { publishTargets } from '@/lib/stats/quota';

// Fee notices of the ad list's warning triangle keyed by file, plus `targets`: the files a publish would post anew
// (active ads not online, and published ads due for republishing). Rule-only, so it never asks Kleinanzeigen;
// before the first sync a published ad is unknown, not „not online“.
export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return NextResponse.json({ detail: 'Anmeldung erforderlich' }, { status: 401 });
    const catalog = loadCatAttrsData();
    if (!catalog) return NextResponse.json({ notices: {}, targets: [] });
    const listed = buildAdList(user.workspace, { migrate: false }).ads;
    const stats = loadStats(user.workspace);
    const current = currentStats(stats);
    const due = new Set(publishTargets(user.workspace, { ads: 'due' }, listed));
    const targets = listed.filter((ad) => (
      ad.item.active !== false && !ad.item.is_archived
      && (due.has(ad) || (current.last_updated ? !isOnlineOnKA(ad.item, current) : !ad.item.id))
    ));
    return NextResponse.json({
      notices: await feeNoticesOf(user.workspace, catalog, listed, targets, () => false),
      targets: targets.map(({ item }) => item.file),
    });
  } catch (error) {
    return handleApiError(error);
  }
}
