import { reasonOf } from '@/lib/log/reason';
import fs from 'fs';
import { buildAdList } from '@/lib/ads/ad-list';
import { isExpiringSoon, isReserved, statsFor } from '@/lib/ads/status';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { currentStats } from '@/lib/stats/current-stats';
import { todayStamp } from '@/lib/update-check/pill-state';
import { notify } from './send';
import { isPushDisabled } from './vapid';
import { readSubscriptions } from './store';
import { readPushState, updatePushState } from './state';
import { allWorkspaces } from './workspaces';

/** Ids of the ads of `ws` that end within the warning window and were not announced today yet. */
function dueAdIds(ws: string, today: string): string[] {
  const notified = readPushState(ws).expiryNotified ?? {};
  const stats = currentStats(loadStats(ws));
  const ids: string[] = [];
  for (const { item } of buildAdList(ws, { migrate: false }).ads) {
    if (!item.id || item.is_orphaned || item.is_archived || item.active === false) continue;
    const entry = statsFor(item, stats);
    if (isReserved(item, entry) || !isExpiringSoon(item, entry)) continue;
    if (notified[String(item.id)] !== today) ids.push(String(item.id));
  }
  return ids;
}

/** One aggregated push per workspace with devices, each ad at most once per day. Never throws. */
export async function checkExpiringAds(now: Date = new Date()): Promise<void> {
  if (isPushDisabled()) return;
  const today = todayStamp(now);
  let workspaces: string[];
  try {
    workspaces = allWorkspaces();
  } catch (err) {
    console.warn('[push] expiry check:', reasonOf(err));
    return;
  }
  for (const ws of workspaces) {
    try {
      if (!fs.existsSync(ws) || readSubscriptions(ws).length === 0) continue;
      const ids = dueAdIds(ws, today);
      if (ids.length === 0) continue;
      // Only today's entries matter for the dedup: older days drop out here.
      updatePushState(ws, (state) => {
        const kept = Object.fromEntries(Object.entries(state.expiryNotified ?? {}).filter(([, day]) => day === today));
        for (const id of ids) kept[id] = today;
        state.expiryNotified = kept;
      });
      notify(ws, {
        type: 'ad_expiring',
        title: 'Anzeigen laufen ab',
        body: ids.length === 1 ? '1 Anzeige läuft bald ab – Laufzeit unter „Anzeigen“ verlängern' : `${ids.length} Anzeigen laufen bald ab – Laufzeit unter „Anzeigen“ verlängern`,
        url: '/ads',
        tag: 'ad-expiring',
      });
    } catch (err) {
      console.warn('[push] expiry check:', reasonOf(err));
    }
  }
}
