import type { ZodType } from 'zod';

/** `user`: one file set per workspace; `global`: one per installation (BOT_DIR). */
export type Scope = 'user' | 'global';

export type Group = 'ads' | 'account' | 'fixed' | 'function';

/**
 * Where a value lived before the store: a file relative to its scope root, or a localStorage key.
 * With `read`, `toTarget` and `count` the startup migration moves the file into the dataset.
 */
export interface LegacySource {
  file?: string;
  localStorageKey?: string;
  /** Raw legacy content of the workspace; null when there is no file, throws when it is broken. */
  read?(ws: string): unknown;
  /** Raw content as the target holds it: the value, or `{ current?, entries }` for month-partitioned datasets. */
  toTarget?(raw: unknown): unknown;
  /** Number of items in the raw legacy content. */
  count?(raw: unknown): number;
  /** Number of items in the target form; defaults to `count`. */
  countTarget?(target: unknown): number;
}

/** Retention: only the newest entry, or a bounded history. */
export type Keep = 'latest' | { perDay?: number; days?: number; max?: number };

/** One dated record of a month-partitioned dataset; `at` is an ISO timestamp (or `yyyy-mm-dd`). */
export interface Entry<E = unknown> {
  at: string;
  value: E;
}

export interface MonthMeta {
  name: string;
  version: number;
  month: string;
}

/**
 * How a month file is laid out. The encoded document must carry the numeric `version` of the dataset.
 * Default: `{ name, version, month, entries }`.
 */
export interface MonthCodec<E = unknown> {
  encodeMonth(entries: Entry<E>[], meta: MonthMeta): unknown;
  decodeMonth(raw: unknown): Entry<E>[];
}

export interface DatasetEntry<T> {
  name: string;
  scope: Scope;
  group: Group;
  schema: ZodType<T>;
  version: number;
  /** Step from version N to N + 1, keyed by N. */
  migrate?: Record<number, (v: unknown) => unknown>;
  legacy?: LegacySource;
  keep?: Keep;
  ttlMs?: number;
  mode?: 0o600;
  read: 'users' | 'admin' | 'server';
  partition?: 'month';
  /** File of a plain dataset relative to `.data/`; defaults to `<name>.json`. */
  file?: string;
  /** Month file layout; only for `partition: 'month'`. */
  codec?: MonthCodec<any>;
  /** Part of the account history that clearing a user's history removes. */
  history?: true;
  /** Builds the content of `<yyyy-mm>.summary.json` from a month's entries. */
  summarize?(month: string, entries: Entry<any>[]): unknown;
}

export interface SettingEntry<T> {
  key: string;
  scope: Scope;
  schema: ZodType<T>;
  default: T;
  revisioned?: boolean;
  /** Value written once at start for every scope root that has none (after the legacy files were migrated); never on read. */
  seed?: () => T;
  /** Readable and writable through `/api/settings`; keys without it are for server code only. */
  client?: boolean;
  legacy?: LegacySource;
}

/** Thrown when a revisioned write carries a revision other than the stored one. */
export class StaleRevisionError extends Error {
  constructor(
    public readonly key: string,
    public readonly expected: number,
    public readonly actual: number,
  ) {
    super(`Stale revision for "${key}": expected ${expected}, stored ${actual}`);
    this.name = 'StaleRevisionError';
  }
}

/** Thrown by a legacy `read` or `toTarget` when the legacy file was written by a newer app version: it is left alone. */
export class LegacyNewerError extends Error {
  constructor() {
    super('legacy file written by a newer version');
    this.name = 'LegacyNewerError';
  }
}
