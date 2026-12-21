import type { AdStatsEntry, AdStatsRecord, PriceSuggestion, StatsFile, StatsQuota } from '@/types/stats';
import { fetchKaAds, loadSessionUserId, type KaAdsResult, type KaManageAd } from '@/lib/ka/management-api';
import { ACCOUNT_CHANGED_PROMPT } from '@/lib/ka/account-prompt';
import { KA_ORIGINS } from '@/lib/browser/cookies';
import { recordSync, updateStatsCurrent } from '@/lib/store/ad-stats';
import type { CurrentDoc, DayEntry } from '@/lib/store/ad-stats-dataset';
import { dataset } from '@/lib/store/dataset';
import type { PriceDay, QuotaDay } from '@/lib/store/history-datasets';
import { recordQuota } from '@/lib/store/history';
import { checkKaAccount } from '@/lib/store/ka-account';
import { RECENT_HISTORY } from '@/lib/store/recent-history';
import { adHistory, recentHistory } from '@/lib/store/views/ad-stats';

/** Recorded days per ad the quick activity checks (`views_delta_1d`, `activity_last_7d`) look at. */
const RECENT_DAYS = 8;

/** Told after a sync stored new quota numbers. Loaded on demand: the push modules reach back into the stats and bot modules (import cycle). */
function warnAboutQuota(workspace: string): void {
  void import('@/lib/push/quota-warning').then((m) => m.checkQuotaWarning(workspace)).catch(() => {});
}

/** The stats file as the readers know it, built once per stored state of a workspace. */
interface LoadedStats {
  quota: StatsQuota | null;
  prices: Record<string, PriceSuggestion> | null;
  file: StatsFile;
}

const loaded = new WeakMap<CurrentDoc, LoadedStats>();

/**
 * Current state of every online ad plus the quota, in the shape the readers of the former stats file expect. The
 * per-ad `history` is not stored in the record: it reads the month files when it is first asked for.
 */
export function loadStats(workspace: string): StatsFile {
  const cur = dataset<CurrentDoc, DayEntry>('ad-stats', workspace).read();
  const quota = dataset<StatsQuota, QuotaDay>('quota', workspace).read();
  const prices = dataset<Record<string, PriceSuggestion>, PriceDay>('price-suggestions', workspace).read();
  if (!cur) return { last_updated: '', ads: {}, ...(quota ? { quota } : {}) };
  const known = loaded.get(cur);
  if (known && known.quota === quota && known.prices === prices) return known.file;

  let all: ReturnType<typeof adHistory> | null = null;
  let recent: ReturnType<typeof recentHistory> | null = null;
  const online = Object.entries(cur.ads).filter(([, ad]) => !ad.deleted_at && ad.current);
  const ads: Record<string, AdStatsRecord> = {};
  for (const [id, ad] of online) {
    const suggestion = prices?.[id];
    const record = { current: ad.current, ...(suggestion ? { price_suggestion: suggestion } : {}) } as AdStatsRecord;
    Object.defineProperty(record, 'history', { configurable: true, get: () => (all ??= adHistory(workspace)).get(id) ?? {} });
    Object.defineProperty(record, RECENT_HISTORY, {
      configurable: true,
      get: () => (recent ??= recentHistory(workspace, online.map(([key]) => key), RECENT_DAYS)).get(id) ?? {},
    });
    ads[id] = record;
  }
  const file: StatsFile = { last_updated: cur.last_updated, schema_version: 1, ads, ...(quota ? { quota } : {}) };
  loaded.set(cur, { quota, prices, file });
  return file;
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
export async function setStatsStates(workspace: string, states: Map<number, string>): Promise<void> {
  await updateStatsCurrent(workspace, (doc) => {
    let changed = false;
    for (const [id, state] of states) {
      const ad = doc.ads[String(id)];
      if (!ad?.current || ad.deleted_at || ad.current.state === state) continue;
      ad.current.state = state;
      changed = true;
    }
    return changed;
  });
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

/** Keep the quota of a sync; a failed write is logged and never fails the sync. */
async function storeQuota(workspace: string, quota: StatsQuota): Promise<void> {
  try {
    await recordQuota(workspace, quota);
  } catch (err) {
    console.warn(`[stats] quota not stored for ${workspace}:`, err instanceof Error ? err.message : err);
  }
}

/**
 * Fetch ad stats from the KA management API and store them in the workspace's `ad-stats` dataset.
 * Runs entirely via HTTP — no Chrome or CDP dependency. Stats change only on a complete list.
 * A session of another Kleinanzeigen account than the stored history asks nothing and writes nothing.
 */
export async function fetchAdStats(workspace: string, options: { browserPort?: number } = {}): Promise<KaAdsResult> {
  if (await checkKaAccount(workspace, loadSessionUserId(workspace)) === 'account_changed') return { status: 'account_changed' };
  const result = await fetchKaAds(workspace, options);
  if (result.status !== 'ok') return result;
  // An empty list is more likely a hiccup than "every ad is gone": keep the known ad stats. The account usage
  // is its own number (deleted ads still count), so it is stored anyway.
  if (result.ads.length === 0) {
    if (result.quota) {
      await storeQuota(workspace, result.quota);
      warnAboutQuota(workspace);
    }
    return result;
  }
  // The array order is Kleinanzeigen's own listing order (most recently changed first) across pages.
  await recordSync(workspace, result.ads.map((ad, i) => ({ id: ad.id, entry: buildStatsEntry(ad, i) })));
  // A response without a usage list keeps the last known one instead of dropping it.
  if (result.quota) {
    await storeQuota(workspace, result.quota);
    // The numbers are stored: a device whose quota share was just reached is told (never blocks or fails the sync).
    warnAboutQuota(workspace);
  }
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
    case 'account_changed':
      return `Status-Abgleich angehalten: ${ACCOUNT_CHANGED_PROMPT}`;
  }
}
