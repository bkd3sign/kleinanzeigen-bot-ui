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
import { toNFC } from '@/lib/images/normalize';
import { formatTimeBerlin } from '@/lib/format-date';
import { readQueue } from '@/lib/publish-throttle/store';
import { previewQueue } from '@/lib/publish-throttle/preview';
import { allWorkspaces } from './workspaces';

interface DueAd {
  id: string;
  file: string;
}

/** The ads of `ws` that end within the warning window and were not announced today yet. */
function dueAds(ws: string, today: string): DueAd[] {
  const notified = readPushState(ws).expiryNotified ?? {};
  const stats = currentStats(loadStats(ws));
  const due: DueAd[] = [];
  for (const { item } of buildAdList(ws, { migrate: false }).ads) {
    if (!item.id || item.is_orphaned || item.is_archived || item.active === false) continue;
    const entry = statsFor(item, stats);
    if (isReserved(item, entry) || !isExpiringSoon(item, entry)) continue;
    if (notified[String(item.id)] !== today) due.push({ id: String(item.id), file: toNFC(item.file ?? '') });
  }
  return due;
}

/** Push body: the queued ads are named separately (with their start) from those no republication is planned for. */
export function expiryBody(ws: string, due: DueAd[], now: Date): string {
  const head = due.length === 1 ? '1 Anzeige läuft bald ab' : `${due.length} Anzeigen laufen bald ab`;
  if (readQueue(ws).entries.length === 0) return `${head} – Laufzeit unter „Anzeigen“ verlängern`;
  const preview = previewQueue(ws, now);
  const waitingFiles = new Map(preview.entries.map((e) => [toNFC(e.file), e.startAt]));
  const queued = due.filter((d) => waitingFiles.has(d.file));
  if (queued.length === 0) return `${head} – Laufzeit unter „Anzeigen“ verlängern`;
  const starts = queued.map((d) => waitingFiles.get(d.file)).filter((s): s is string => s !== undefined).sort();
  const start = starts[0] ?? preview.nextStartAt;
  const waiting = queued.length === 1 ? '1 davon wartet schon' : `${queued.length} davon warten schon`;
  const when = preview.stop || preview.adminPaused ? ' (Warteschlange angehalten)' : start ? ` (Start ${formatTimeBerlin(new Date(start))})` : '';
  const rest = due.length - queued.length;
  const unplanned = rest === 0 ? '' : `, ${rest} ${rest === 1 ? 'ist' : 'sind'} nicht eingeplant`;
  return `${head} – ${waiting}${when}${unplanned}.`;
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
      const due = dueAds(ws, today);
      if (due.length === 0) continue;
      // Only today's entries matter for the dedup: older days drop out here.
      await updatePushState(ws, (state) => {
        const kept = Object.fromEntries(Object.entries(state.expiryNotified ?? {}).filter(([, day]) => day === today));
        for (const { id } of due) kept[id] = today;
        state.expiryNotified = kept;
      });
      notify(ws, {
        type: 'ad_expiring',
        title: 'Anzeigen laufen ab',
        body: expiryBody(ws, due, now),
        url: '/ads',
        tag: 'ad-expiring',
      });
    } catch (err) {
      console.warn('[push] expiry check:', reasonOf(err));
    }
  }
}
