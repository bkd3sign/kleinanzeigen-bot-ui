import type { Category } from '@/lib/store/storage-labels';

export interface CategoryStat {
  bytes: number;
  files: number;
  /** Folders (relative to the workspace) that hold this category's files. */
  folders: string[];
  /** Ad files (YAML) and image files among the files; only counted for categories that keep ads with their photos. */
  parts?: { ads: number; images: number };
}

export interface DatasetStat {
  name: string;
  bytes: number;
  files: number;
  /** Oldest entry of a month-partitioned dataset (ISO date), null for single-value files. */
  oldest: string | null;
  /** Latest modification of the dataset's files (ISO). */
  lastWrite: string | null;
  /** Format version the app writes; null for files that are no registered dataset. */
  version: number | null;
}

export interface WorkspaceSize {
  measuredAt: string;
  bytes: number;
  files: number;
  categories: Record<Category, CategoryStat>;
  datasets: DatasetStat[];
  /** Oldest history entry over all datasets. */
  oldest: string | null;
}

interface Count { bytes: number; files: number }

export interface SharedSize {
  measuredAt: string;
  /** Settings and system files in the installation folder; null in the single-user layout (counted in the workspace). */
  config: Count | null;
  botLog: Count | null;
  /** Datasets shared by all users. */
  data: Count | null;
  other: Count | null;
  freeBytes: number | null;
  totalBytes: number | null;
  /** Size of the installed bot binary; null when it is not a plain file. */
  botBinaryBytes: number | null;
}

export interface RetentionPeriods {
  ads: string;
  account: string;
}

/** GET /api/data/history: the caller's own overview. */
export interface OwnStorage {
  size: WorkspaceSize | null;
  measuring: boolean;
  failed: boolean;
  retention: RetentionPeriods;
}

export interface StorageUserSize {
  id: string;
  name: string;
  size: WorkspaceSize | null;
  measuring: boolean;
  /** The last measurement failed; the overview stops asking until someone refreshes. */
  failed: boolean;
}

/** What a retention pass would remove (or removed). */
export interface RetentionTotals {
  entriesRemoved: number;
  filesRemoved: number;
  errors: number;
}

/** GET /api/admin/storage. */
export interface AdminStorage {
  retention: RetentionPeriods;
  adCount: number;
  /** Estimated ad-history size per period for the admin's own ad count; null for the unlimited period. */
  estimates: Record<string, number | null>;
  /** Estimated account-history size per period, extrapolated from the admin's own measured history; null where it cannot be told. */
  accountEstimates: Record<string, number | null>;
  users: StorageUserSize[];
  shared: SharedSize | null;
  measuringShared: boolean;
  sharedFailed: boolean;
  lowDisk: boolean;
  /** Under low disk space: what the next shorter ad-history period would free. */
  shorter: { option: string; entriesRemoved: number; filesRemoved: number } | null;
}

/** One store problem: a dataset (or the settings file) by name, never its content. */
export interface StoreIssue {
  kind: 'migration-failed' | 'unreadable' | 'write-failed' | 'read-failed';
  name: string;
  /** ISO time of the event. */
  at: string;
  /** Reason of a failed migration, hint of an unreadable file, error code of a failed write or read. */
  detail: string | null;
}

/** GET /api/system/store-health and `store` in GET /api/system/health. */
export interface StoreHealth {
  issues: StoreIssue[];
  /** Exclusive directory creation does not work on the data folder's filesystem. */
  lockUnreliable: boolean;
}

