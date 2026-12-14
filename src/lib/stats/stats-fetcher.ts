import fs from 'fs';
import path from 'path';
import type { StatsFile, AdStatsEntry, AdStatsHistoryEntry } from '@/types/stats';
import { fetchKaAds, type KaAdsResult, type KaManageAd } from '@/lib/ka/management-api';
import { KA_ORIGINS } from '@/lib/browser/cookies';

/** Told after a sync stored new quota numbers. Loaded on demand: the push modules reach back into the stats and bot modules (import cycle). */
function warnAboutQuota(workspace: string): void {
  void import('@/lib/push/quota-warning').then((m) => m.checkQuotaWarning(workspace)).catch(() => {});
}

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

/** Format version this app writes; a file with a higher one is read but never written. */
export const STATS_SCHEMA_VERSION = 1;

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

    raw.schema_version = typeof raw.schema_version === 'number' ? raw.schema_version : 1;
    return raw as unknown as StatsFile;
  } catch {
    return { last_updated: '', ads: {} };
  }
}

// Workspaces whose file was already checked for the one-time backup in this process.
const backupChecked = new Set<string>();

/** Keep the file as it was before this app first rewrites it in the current format (`.ad-stats.json.bak`, once). */
function keepBackupOnce(target: string): void {
  if (backupChecked.has(target)) return;
  backupChecked.add(target);
  const backup = `${target}.bak`;
  if (fs.existsSync(backup) || !fs.existsSync(target)) return;
  let migrates = true;
  try {
    migrates = (JSON.parse(fs.readFileSync(target, 'utf-8')) as Record<string, unknown>).schema_version === undefined;
  } catch { /* unreadable file: keep it too */ }
  if (migrates) fs.copyFileSync(target, backup);
}

/** False when nothing was written because the file has a newer format than this app knows. */
function saveStats(workspace: string, stats: StatsFile): boolean {
  const target = path.join(workspace, STATS_FILE);
  if ((stats.schema_version ?? 1) > STATS_SCHEMA_VERSION) {
    console.warn(`[stats] ${target} has a newer format (version ${stats.schema_version}) than this app knows – not writing`);
    return false;
  }
  keepBackupOnce(target);
  // tmp + rename: a bot job and an on-demand sync may both write, a reader never sees half a file.
  const temp = `${target}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ ...stats, schema_version: STATS_SCHEMA_VERSION }), 'utf-8');
  fs.renameSync(temp, target);
  return true;
}

const writeQueues = new Map<string, Promise<unknown>>();

/**
 * The one way to change the stats file from async code: writes of a workspace run one after another, each on the
 * file as it is when its turn comes (so a slow price request never overwrites a sync that landed meanwhile).
 * `change` edits the loaded file in place; returning `false` skips the write. Resolves to whether the file was written.
 */
export function updateKaState(workspace: string, change: (stats: StatsFile) => boolean | void): Promise<boolean> {
  const run = (writeQueues.get(workspace) ?? Promise.resolve()).then(() => {
    const stats = loadStats(workspace);
    return change(stats) === false ? false : saveStats(workspace, stats);
  });
  writeQueues.set(workspace, run.catch(() => undefined));
  return run;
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
export function buildStatsEntry(ad: KaManageAd, kaOrder?: number): AdStatsEntry {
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
    ...(kaOrder !== undefined ? { ka_order: kaOrder } : {}),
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
    const quota = result.quota;
    if (quota) await updateKaState(workspace, (stats) => { stats.quota = quota; });
    if (quota) warnAboutQuota(workspace);
    return result;
  }
  const fetchedAds = result.ads;

  await updateKaState(workspace, (stats) => {
    const now = new Date().toISOString();
    const dateKey = now.split('T')[0];
    const apiIds = new Set(fetchedAds.map(a => String(a.id)));

    // Remove entries for ads no longer published on KA
    for (const key of Object.keys(stats.ads)) {
      if (!apiIds.has(key)) delete stats.ads[key];
    }

    fetchedAds.forEach((ad, i) => {
      const key = String(ad.id);
      // The array order is Kleinanzeigen's own listing order ("zuletzt geändert oben") across pages.
      const entry = buildStatsEntry(ad, i);
      const existing = stats.ads[key];
      // Sections the sync does not own (price_suggestion, unknown keys) stay with the record.
      stats.ads[key] = {
        ...existing,
        current: entry,
        history: { ...(existing?.history ?? {}), [dateKey]: toHistoryEntry(entry) },
      };
    });

    stats.last_updated = now;
    // A response without a usage list keeps the last known one instead of dropping it.
    if (result.quota) stats.quota = result.quota;
  });
  // The numbers are stored: a device whose quota share was just reached is told (never blocks or fails the sync).
  if (result.quota) warnAboutQuota(workspace);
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
