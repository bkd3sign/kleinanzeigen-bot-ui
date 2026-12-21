// Metrics snapshot — no timestamp (date is the key in history)
export interface AdStatsHistoryEntry {
  views: number;
  watchlist: number;
  replies: number;
  state: string;
  expires_at: string | null;
}

// Current snapshot — metrics plus activation date
export interface AdStatsEntry extends AdStatsHistoryEntry {
  activated_at: string | null;
  /** Title and link of the ad on Kleinanzeigen as of the last sync; absent in entries written before they were stored. */
  title?: string;
  url?: string | null;
  /**
   * When the snapshot this entry comes from was taken (`last_updated` of the stats file). Set on the client by
   * `statsFor`; absent = unknown, which counts as fresh.
   */
  snapshot_at?: string | null;
  /**
   * Position in Kleinanzeigen's own listing order (most recently changed first) at the last sync;
   * absent when the ad was not in the synced list (draft, orphaned, sync-status fallback).
   */
  ka_order?: number;
  /**
   * Views gained since the previous recorded day (computed server-side from the per-ad history,
   * which itself never leaves the server); absent without at least two recorded days.
   */
  views_delta_1d?: number;
  /**
   * Whether views, watchlist or replies grew within the last 7 recorded days (computed server-side from the
   * per-ad history); `false` = recorded history without growth, absent = unknown (no history). Stock values
   * alone do not count: an ad stays cold once nothing moved for a week, even with a full watchlist.
   */
  activity_last_7d?: boolean;
  /** Built from the `online_state`/`expires_on` the bot's `sync-status` wrote into the ad file; only used while the own sync has no entry. */
  from_sync_status?: true;
  /** Price recommendation of the ad (from the `price-suggestions` dataset); filled by the background fetch after a sync. */
  price_suggestion?: PriceSuggestion;
}

/** Kleinanzeigen's price recommendation for one ad, stored once per ad and reused until it ages or the ad's request inputs change. */
export interface PriceSuggestion {
  recommended: number;
  /** Lower end of the typical range. */
  min: number;
  /** Upper end of the typical range. */
  max: number;
  /** Number of comparable offers the recommendation is based on. */
  offers: number;
  /** Stable hash of title, category and attributes: what the request was made for (not the price). */
  for_input: string;
  /** ISO timestamp of the request. */
  fetched_at: string;
}

export interface AdStatsRecord {
  current: AdStatsEntry;
  history: Record<string, AdStatsHistoryEntry>; // key = YYYY-MM-DD
  /** Price recommendation of the ad; stored in the `price-suggestions` dataset and merged in when the stats are loaded. */
  price_suggestion?: PriceSuggestion;
}

/** New/live ads Kleinanzeigen counts for the account in one quota bucket (`CONSUMER_GOODS`, `VEHICLE_PARTS`, …). */
export interface QuotaBucket {
  bucket: string;
  /** New ads within Kleinanzeigen's rolling 30 days. */
  newAds: number;
  liveAds: number | null;
}

/** Account usage of the last sync; limits come from the catalog's fee sets, never from the account. */
export interface StatsQuota {
  buckets: QuotaBucket[];
  fetched_at: string;
}

export interface StatsFile {
  last_updated: string;
  /** Format version of the legacy stats file this object was built from. */
  schema_version?: number;
  ads: Record<string, AdStatsRecord>; // key = KA ad ID (string)
  /** Account usage of the last sync; absent while no sync carried one. */
  quota?: StatsQuota;
}

/** One day of the `ad-stats/daily` view: gains of views/replies since the ad's previous recorded day, summed over all ads; watchlist = summed stock. */
export interface DailyTotal {
  date: string; // YYYY-MM-DD
  views: number;
  watchlist: number;
  replies: number;
}

// Result of one on-demand sync with Kleinanzeigen (src/lib/stats/live-sync.ts).
export type SyncFailure = 'no-session' | 'expired' | 'blocked' | 'unreachable' | 'deferred' | 'account_changed';
export type SyncStatus = 'ok' | SyncFailure;

export type SyncOutcome =
  | { status: 'ok'; ads: number }
  | { status: SyncFailure }
  | { status: 'skipped'; reason: 'fresh' | 'backoff' | 'job-running' };

export interface SyncState {
  /** A sync request to Kleinanzeigen is running right now. */
  syncing: boolean;
  /** Result of the last sync attempt since the server started; null before the first one. */
  sync_status: SyncStatus | null;
}

/** `GET /api/stats`: current values of every ad plus the sync state. */
export interface StatsResponse extends SyncState {
  last_updated: string | null;
  ads: Record<string, AdStatsEntry>;
  quota?: StatsQuota;
}

/** The figures of one id of a repost chain (one round). */
export interface AdChainRound {
  /** Position in the chain, 1 for the first id. */
  index: number;
  /** First recorded day (`yyyy-mm-dd`); null when no day of the round is known. */
  from: string | null;
  /** Last recorded day of a closed round; null while the round is online (and when the end is unknown, see `online`). */
  to: string | null;
  /** The round of the id that is still online. */
  online: boolean;
  views: number;
  watchlist: number;
  replies: number;
}

/**
 * One row of the `ad-stats/chains` view: an ad that was reposted (under its newest id) or that is gone for good.
 * Figures are totals over every id of the chain; `deleted` rows have no online id left and carry the last title.
 */
export interface AdChainRow {
  /** Newest id of the chain. */
  id: string;
  /** Every id of the chain in repost order. */
  ids: string[];
  title: string;
  deleted: boolean;
  reposts: number;
  /** The figures of every id of the chain in repost order; the row's totals are their sums. */
  rounds: AdChainRound[];
  views: number;
  watchlist: number;
  replies: number;
}

/** `ad-stats/current`: the current values of every ad (what the readers of the stats need; no sync state). */
export interface CurrentStats {
  last_updated?: string | null;
  ads: Record<string, AdStatsEntry>;
}

/** `POST /api/stats/refresh` */
export interface RefreshResponse extends SyncState {
  outcome: SyncOutcome;
  last_updated: string | null;
}
