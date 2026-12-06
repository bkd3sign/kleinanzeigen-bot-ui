import fs from 'fs';
import path from 'path';
import type { StatsFile, AdStatsEntry, AdStatsHistoryEntry } from '@/types/stats';
import { fetchKaAds, type KaAdsResult, type KaManageAd } from '@/lib/ka/management-api';
import { KA_ORIGINS } from '@/lib/browser/cookies';

const STATS_FILE = '.ad-stats.json';

function toHistoryEntry(entry: AdStatsEntry): AdStatsHistoryEntry {
  return {
    views: entry.views,
    watchlist: entry.watchlist,
    replies: entry.replies,
    state: entry.state,
    expires_at: entry.expires_at,
  };
}

function migrateHistoryEntry(e: Record<string, unknown>): AdStatsHistoryEntry {
  return {
    views: (e.views as number) ?? 0,
    watchlist: (e.watchlist as number) ?? 0,
    replies: (e.replies as number) ?? 0,
    state: (e.state as string) ?? 'unknown',
    expires_at: (e.expires_at as string | null) ?? null,
  };
}

export function loadStats(workspace: string): StatsFile {
  const filePath = path.join(workspace, STATS_FILE);
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as Record<string, unknown>;
    const ads = raw.ads as Record<string, { current: Record<string, unknown>; history: unknown }>;

    for (const record of Object.values(ads)) {
      // Migrate array → date-keyed object
      if (Array.isArray(record.history)) {
        const migrated: Record<string, AdStatsHistoryEntry> = {};
        for (const e of record.history as Array<Record<string, unknown>>) {
          const dateKey = ((e.at as string) ?? '').split('T')[0] || new Date().toISOString().split('T')[0];
          migrated[dateKey] = migrateHistoryEntry(e);
        }
        record.history = migrated;
      }
    }

    return raw as unknown as StatsFile;
  } catch {
    return { last_updated: '', ads: {} };
  }
}

function saveStats(workspace: string, stats: StatsFile): void {
  // tmp + rename: a bot job and an on-demand sync may both write, a reader never sees half a file.
  const target = path.join(workspace, STATS_FILE);
  const temp = `${target}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(stats), 'utf-8');
  fs.renameSync(temp, target);
}

/** IDs of ads reserved on KA (state "paused") per the last stats sync of this workspace. */
export function loadReservedIds(workspace: string): Set<number> {
  return new Set(
    Object.entries(loadStats(workspace).ads)
      .filter(([, record]) => record.current?.state === 'paused')
      .map(([id]) => Number(id)),
  );
}

/** Overwrite the current KA state of known ads (e.g. right after the bot confirmed a reserve). */
export function setStatsStates(workspace: string, states: Map<number, string>): void {
  const stats = loadStats(workspace);
  let changed = false;
  for (const [id, state] of states) {
    const record = stats.ads[String(id)];
    if (!record?.current || record.current.state === state) continue;
    record.current.state = state;
    changed = true;
  }
  if (changed) saveStats(workspace, stats);
}

/** Drop the entries of ads the bot just deleted: an empty KA list (everything deleted) never clears them otherwise. */
export function removeStatsEntries(workspace: string, ids: number[]): void {
  const stats = loadStats(workspace);
  let changed = false;
  for (const id of ids) {
    if (!(String(id) in stats.ads)) continue;
    delete stats.ads[String(id)];
    changed = true;
  }
  if (changed) saveStats(workspace, stats);
}

/** Absolute link to the ad on Kleinanzeigen from the management list's `seoUrl` (a path); null when it has none. */
function kaAdUrl(seoUrl: string | undefined): string | null {
  return seoUrl?.startsWith('/') ? `${KA_ORIGINS[0]}${seoUrl}` : null;
}

// Exported for unit testing
export function buildStatsEntry(ad: KaManageAd): AdStatsEntry {
  return {
    views: ad.viewCount ?? 0,
    watchlist: ad.watchCount ?? 0,
    replies: ad.replies ?? 0,
    state: ad.state ?? 'unknown',
    activated_at: ad.activationDate || null,
    expires_at: ad.endDate || null,
    // Title and link let the dashboard name online ads that have no local file (and spot a duplicate of a local ad).
    title: ad.title ?? '',
    url: kaAdUrl(ad.seoUrl),
  };
}

/**
 * Fetch ad stats from the KA management API and persist to {workspace}/.ad-stats.json.
 * Runs entirely via HTTP — no Chrome or CDP dependency. Stats change only on a complete list.
 */
export async function fetchAdStats(workspace: string, options: { browserPort?: number } = {}): Promise<KaAdsResult> {
  const result = await fetchKaAds(workspace, options);
  if (result.status !== 'ok') return result;
  // An empty list is more likely a hiccup than "every ad is gone": keep the known ad stats. The account usage
  // is its own number (deleted ads still count), so it is stored anyway.
  if (result.ads.length === 0) {
    if (result.quota) saveStats(workspace, { ...loadStats(workspace), quota: result.quota });
    return result;
  }
  const fetchedAds = result.ads;

  const stats = loadStats(workspace);
  const now = new Date().toISOString();
  const dateKey = now.split('T')[0];
  const apiIds = new Set(fetchedAds.map(a => String(a.id)));

  // Remove entries for ads no longer published on KA
  for (const key of Object.keys(stats.ads)) {
    if (!apiIds.has(key)) delete stats.ads[key];
  }

  for (const ad of fetchedAds) {
    const key = String(ad.id);
    const entry = buildStatsEntry(ad);
    const existing = stats.ads[key];
    stats.ads[key] = {
      current: entry,
      history: { ...(existing?.history ?? {}), [dateKey]: toHistoryEntry(entry) },
    };
  }

  stats.last_updated = now;
  // A response without a usage list keeps the last known one instead of dropping it.
  if (result.quota) stats.quota = result.quota;
  saveStats(workspace, stats);
  return result;
}

/** Job log line for one status sync with KA (status + end date of the own ads). */
export function kaSyncMessage(result: KaAdsResult): string {
  switch (result.status) {
    case 'ok':
      if (result.ads.length === 0) {
        return 'Status-Abgleich mit Kleinanzeigen: keine Anzeigen gemeldet – gespeicherte Status und Ablaufdaten bleiben unverändert';
      }
      return `Status-Abgleich mit Kleinanzeigen: ${result.ads.length} ${result.ads.length === 1 ? 'Anzeige' : 'Anzeigen'} aktualisiert (Status, Ablaufdatum)`;
    case 'no-session':
      return 'Status-Abgleich übersprungen: noch keine Kleinanzeigen-Sitzung gespeichert (entsteht beim nächsten Bot-Lauf mit Login)';
    case 'expired':
      return 'Status-Abgleich nicht möglich: Kleinanzeigen-Sitzung abgelaufen (wird beim nächsten Bot-Lauf mit Login erneuert)';
    case 'blocked':
      return 'Status-Abgleich abgelehnt: Kleinanzeigen hat die Anfrage zurückgewiesen (später erneut versuchen)';
    case 'unreachable':
      return 'Status-Abgleich fehlgeschlagen: Kleinanzeigen nicht erreichbar';
    case 'deferred':
      return 'Status-Abgleich wartet: Ein Bot-Lauf nutzt gerade den Browser, ohne Browser lässt Kleinanzeigen keinen Abruf zu – wird nach dem Lauf nachgeholt';
  }
}
