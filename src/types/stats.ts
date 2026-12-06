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
  /** Built from the `online_state`/`expires_on` the bot's `sync-status` wrote into the ad file; only used while the own sync has no entry. */
  from_sync_status?: true;
}

export interface AdStatsRecord {
  current: AdStatsEntry;
  history: Record<string, AdStatsHistoryEntry>; // key = YYYY-MM-DD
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
  ads: Record<string, AdStatsRecord>; // key = KA ad ID (string)
  /** Absent in files written before the quota was synced and while no sync carried one. */
  quota?: StatsQuota;
}

/** One day of `GET /api/stats` `daily`: gains of views/replies since the ad's previous recorded day, summed over all ads; favorites = summed stock. */
export interface DailyTotal {
  date: string; // YYYY-MM-DD
  views: number;
  watchlist: number;
  replies: number;
}

// Result of one on-demand sync with Kleinanzeigen (src/lib/stats/live-sync.ts).
export type SyncFailure = 'no-session' | 'expired' | 'blocked' | 'unreachable' | 'deferred';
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
  /** Per-day totals over all ads, oldest first; empty without enough history. */
  daily?: DailyTotal[];
}

/** `POST /api/stats/refresh` */
export interface RefreshResponse extends SyncState {
  outcome: SyncOutcome;
  last_updated: string | null;
}
