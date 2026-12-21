import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { botDir, journal, readJson, removeLeftoverTmp, writeAtomic } from './file';
import { withFileLock } from './lock';
import { REGISTRY } from './registry';
import type { DatasetEntry, Entry, MonthCodec } from './types';

const looseDoc = z.object({ version: z.number() }).passthrough();

const MONTH_FILE = /^(\d{4}-\d{2})\.json$/;

const defaultCodec: MonthCodec<unknown> = {
  encodeMonth: (entries, meta) => ({ ...meta, entries }),
  decodeMonth: raw => {
    const entries = looseDoc.parse(raw).entries;
    return Array.isArray(entries) ? (entries as Entry<unknown>[]) : [];
  },
};

interface Loaded<T> {
  value: T | null;
  /** The file was written by a newer app version: readable, never written. */
  newer: boolean;
}

interface LoadedMonth<E> {
  entries: Entry<E>[];
  newer: boolean;
  /** The file exists but could not be decoded; writing would destroy it. */
  broken: boolean;
}

const cache = new Map<string, { mtimeMs: number; size: number; result: unknown }>();

/** Result of `load`, recomputed only when the file's mtime or size changed. */
function cachedLoad<R>(file: string, fresh: boolean, load: () => R): R {
  removeLeftoverTmp(path.dirname(file));
  let stat: fs.Stats;
  try {
    stat = fs.statSync(file);
  } catch {
    cache.delete(file);
    return load();
  }
  const hit = cache.get(file);
  if (!fresh && hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.result as R;
  const result = load();
  try {
    const after = fs.statSync(file);
    cache.set(file, { mtimeMs: after.mtimeMs, size: after.size, result });
  } catch {
    // restored or quarantined while reading: do not cache
  }
  return result;
}

function entryFor(name: string): DatasetEntry<unknown> {
  const entry = REGISTRY.find(e => e.name === name);
  if (!entry) throw new Error(`Unknown dataset "${name}"`);
  return entry;
}

function scopeRoot(entry: DatasetEntry<unknown>, ws: string): string {
  return entry.scope === 'global' ? botDir() : ws;
}

function monthDir(entry: DatasetEntry<unknown>, root: string): string {
  return path.join(root, '.data', entry.name);
}

export function valueFile(entry: DatasetEntry<unknown>, root: string): string {
  if (entry.partition === 'month') return path.join(monthDir(entry, root), 'current.json');
  return path.join(root, '.data', entry.file ?? `${entry.name}.json`);
}

function monthFile(entry: DatasetEntry<unknown>, root: string, month: string): string {
  return path.join(monthDir(entry, root), `${month}.json`);
}

function summaryFile(entry: DatasetEntry<unknown>, root: string, month: string): string {
  return path.join(monthDir(entry, root), `${month}.summary.json`);
}

function serialize(entry: DatasetEntry<unknown>, doc: unknown): string {
  return entry.partition === 'month' ? `${JSON.stringify(doc)}\n` : `${JSON.stringify(doc, null, 2)}\n`;
}

function loadValue(entry: DatasetEntry<unknown>, file: string, fresh = false): Loaded<unknown> {
  return cachedLoad(file, fresh, () => {
    const doc = readJson(file, looseDoc);
    if (!doc || !('value' in doc)) return { value: null, newer: false };
    const newer = doc.version > entry.version;
    let value = doc.value;
    if (!newer) {
      for (let from = doc.version; from < entry.version; from++) {
        const step = entry.migrate?.[from];
        if (!step) {
          journal(file, 'missing-migration', { from });
          return { value: null, newer: false };
        }
        value = step(value);
      }
    }
    const parsed = entry.schema.safeParse(value);
    if (!parsed.success) {
      journal(file, 'invalid-dataset', { version: doc.version });
      return { value: null, newer };
    }
    return { value: parsed.data, newer };
  });
}

function loadMonth(entry: DatasetEntry<unknown>, file: string, fresh = false): LoadedMonth<unknown> {
  return cachedLoad(file, fresh, () => {
    const doc = readJson(file, looseDoc);
    if (!doc) return { entries: [], newer: false, broken: fs.existsSync(file) };
    try {
      return { entries: (entry.codec ?? defaultCodec).decodeMonth(doc), newer: doc.version > entry.version, broken: false };
    } catch (err) {
      journal(file, 'invalid-month', { error: (err as Error).message });
      return { entries: [], newer: false, broken: true };
    }
  });
}

function writeMonth(entry: DatasetEntry<unknown>, root: string, month: string, entries: Entry<unknown>[]): void {
  const file = monthFile(entry, root, month);
  const meta = { name: entry.name, version: entry.version, month };
  writeAtomic(file, serialize(entry, (entry.codec ?? defaultCodec).encodeMonth(entries, meta)), entry.mode);
  cache.delete(file);
}

const byAt = (a: Entry<unknown>, b: Entry<unknown>) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);

/** Target of a month-partitioned dataset before it is split into files. */
export interface PartitionedTarget {
  current?: unknown;
  entries: Entry<unknown>[];
}

/** Every file a full dataset content occupies, with its serialized text; used by the startup migration. */
export function planFiles(entry: DatasetEntry<unknown>, root: string, target: unknown): { file: string; text: string }[] {
  const valueDoc = (value: unknown) => ({ name: entry.name, version: entry.version, value });
  if (entry.partition !== 'month') return [{ file: valueFile(entry, root), text: serialize(entry, valueDoc(target)) }];
  const { current, entries } = target as PartitionedTarget;
  const files: { file: string; text: string }[] = [];
  if (current !== undefined) files.push({ file: valueFile(entry, root), text: serialize(entry, valueDoc(current)) });
  const byMonth = new Map<string, Entry<unknown>[]>();
  for (const e of [...entries].sort(byAt)) byMonth.set(e.at.slice(0, 7), [...(byMonth.get(e.at.slice(0, 7)) ?? []), e]);
  for (const [month, list] of [...byMonth].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const meta = { name: entry.name, version: entry.version, month };
    files.push({ file: monthFile(entry, root, month), text: serialize(entry, (entry.codec ?? defaultCodec).encodeMonth(list, meta)) });
  }
  return files;
}

/** Whether any file of the dataset exists under `root`. */
export function targetExists(entry: DatasetEntry<unknown>, root: string): boolean {
  return fs.existsSync(valueFile(entry, root)) || (entry.partition === 'month' && listMonths(entry, root).length > 0);
}

/** Inverse of `planFiles` for verification: rebuilds the target from serialized file texts. */
export function readPlanned(entry: DatasetEntry<unknown>, root: string, texts: Map<string, string>): unknown {
  const parse = (file: string) => JSON.parse(texts.get(file) as string) as { value?: unknown };
  if (entry.partition !== 'month') return parse(valueFile(entry, root)).value;
  const cur = valueFile(entry, root);
  const entries: Entry<unknown>[] = [];
  for (const file of texts.keys()) if (file !== cur) entries.push(...(entry.codec ?? defaultCodec).decodeMonth(parse(file)));
  return { ...(texts.has(cur) ? { current: parse(cur).value } : {}), entries: entries.sort(byAt) };
}

function assertWritable(file: string, state: { newer: boolean; broken?: boolean }): void {
  if (state.newer) {
    journal(file, 'newer-version-not-written');
    throw new Error(`${path.basename(file)} was written by a newer version; not writing`);
  }
  if (state.broken) throw new Error(`${path.basename(file)} is unreadable; not overwriting`);
}

/** Months that have a file, ascending. */
function listMonths(entry: DatasetEntry<unknown>, root: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(monthDir(entry, root));
  } catch {
    return [];
  }
  return names
    .map(n => MONTH_FILE.exec(n)?.[1])
    .filter((m): m is string => m !== undefined)
    .sort();
}

function removeFiles(entry: DatasetEntry<unknown>, root: string, month: string): void {
  for (const file of [monthFile(entry, root, month), summaryFile(entry, root, month)]) {
    for (const suffix of ['', '.bak']) fs.rmSync(`${file}${suffix}`, { force: true });
    cache.delete(file);
  }
}

async function writeSummary(entry: DatasetEntry<unknown>, root: string, month: string, entries: Entry<unknown>[]): Promise<void> {
  if (!entry.summarize) return;
  const file = summaryFile(entry, root, month);
  const summary = entry.summarize(month, entries);
  await withFileLock(file, () => {
    writeAtomic(file, `${JSON.stringify({ name: entry.name, version: entry.version, month, summary })}\n`, entry.mode);
    cache.delete(file);
  });
}

/** Delete a month file with its summary; returns the number of entries it held. */
export async function removeMonth(entry: DatasetEntry<unknown>, root: string, month: string): Promise<number> {
  return withFileLock(monthFile(entry, root, month), () => {
    const count = loadMonth(entry, monthFile(entry, root, month), true).entries.length;
    removeFiles(entry, root, month);
    return count;
  });
}

/** Whether a month file may be pruned: readable, not written by a newer app version, and still in place (a broken file is quarantined by the read). */
export function monthPrunable(entry: DatasetEntry<unknown>, root: string, month: string): boolean {
  const file = monthFile(entry, root, month);
  const loaded = loadMonth(entry, file, true);
  return !loaded.newer && !loaded.broken && fs.existsSync(file);
}

/** Like `removeMonth` for retention: a newer-version or unreadable file stays (journaled); null when skipped. */
export async function removeMonthGuarded(entry: DatasetEntry<unknown>, root: string, month: string): Promise<number | null> {
  const file = monthFile(entry, root, month);
  return withFileLock(file, () => {
    const loaded = loadMonth(entry, file, true);
    if (loaded.newer || loaded.broken) {
      journal(file, 'prune-skipped', { reason: loaded.newer ? 'newer version' : 'unreadable' });
      return null;
    }
    // An unreadable file was moved to `.data/broken/` by the read: nothing is left to delete.
    if (!fs.existsSync(file)) return null;
    removeFiles(entry, root, month);
    return loaded.entries.length;
  });
}

/** Drop entries of a month older than `cutoffIso`; returns how many were removed. A month left empty is deleted. */
export async function trimMonth(entry: DatasetEntry<unknown>, root: string, month: string, cutoffIso: string): Promise<number> {
  const file = monthFile(entry, root, month);
  return withFileLock(file, async () => {
    const loaded = loadMonth(entry, file, true);
    if (loaded.newer || loaded.broken) {
      journal(file, 'prune-skipped', { reason: loaded.newer ? 'newer version' : 'unreadable' });
      return 0;
    }
    const kept = loaded.entries.filter(e => e.at >= cutoffIso);
    const removed = loaded.entries.length - kept.length;
    if (removed === 0) return 0;
    if (kept.length === 0) {
      removeFiles(entry, root, month);
      return removed;
    }
    writeMonth(entry, root, month, kept);
    await writeSummary(entry, root, month, kept);
    return removed;
  });
}

/** Month listing of a dataset under an explicit scope root, for the retention job. */
export function monthPartitions(name: string, root: string): { entry: DatasetEntry<unknown>; months: string[] } {
  const entry = entryFor(name);
  return { entry, months: listMonths(entry, root) };
}

export interface Dataset<T, E = T> {
  /** Latest value (`current.json` for month-partitioned datasets); null until written. */
  read(): T | null;
  /** The stored value was written by a newer app version: readable, never written. */
  newer(): boolean;
  /** Entries of the month files with `from <= at <= to` (dates or ISO timestamps, compared as prefixes). */
  range(from: string, to: string): Entry<E>[];
  /** Read the latest value fresh under the write lock, replace it with `fn(current)`. */
  update(fn: (cur: T | null) => T): Promise<T>;
  write(v: T): Promise<void>;
  /** Add entries to their month files (month-partitioned datasets only). */
  append(entries: Entry<E>[]): Promise<void>;
  /** Like `append`, but an entry replaces the stored one with the same `at`. */
  upsert(entries: Entry<E>[]): Promise<void>;
  /** Months that have a file, ascending (month-partitioned datasets only). */
  months(): string[];
  /** Entries of one month file, ascending by `at`. */
  entriesOf(month: string): Entry<E>[];
  /** Content of `<month>.summary.json`; null when there is none. */
  summaryOf(month: string): unknown;
  /** Rebuild `<month>.summary.json` through the entry's `summarize` hook, if it has one. */
  summarize(month: string): Promise<void>;
}

export function dataset<T, E = T>(name: string, ws: string): Dataset<T, E> {
  const entry = entryFor(name);
  const root = scopeRoot(entry, ws);
  const file = valueFile(entry, root);
  const partitioned = entry.partition === 'month';
  const requireMonths = () => {
    if (!partitioned) throw new Error(`Dataset "${name}" is not month-partitioned`);
  };

  const store = (value: T) => {
    const parsed = entry.schema.parse(value) as T;
    writeAtomic(file, serialize(entry, { name, version: entry.version, value: parsed }), entry.mode);
    cache.delete(file);
    return parsed;
  };

  return {
    read: () => loadValue(entry, file).value as T | null,

    newer: () => loadValue(entry, file).newer,

    range(from, to) {
      requireMonths();
      const out: Entry<E>[] = [];
      for (const month of listMonths(entry, root)) {
        if (month < from.slice(0, 7) || month > to.slice(0, 7)) continue;
        for (const e of loadMonth(entry, monthFile(entry, root, month)).entries as Entry<E>[]) {
          if (e.at.slice(0, from.length) >= from && e.at.slice(0, to.length) <= to) out.push(e);
        }
      }
      return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    },

    update: fn =>
      withFileLock(file, () => {
        const loaded = loadValue(entry, file, true);
        assertWritable(file, loaded);
        return store(fn(loaded.value as T | null));
      }),

    write: v =>
      withFileLock(file, () => {
        assertWritable(file, loadValue(entry, file, true));
        store(v);
      }),

    async append(entries) {
      requireMonths();
      const byMonth = new Map<string, Entry<E>[]>();
      for (const e of entries) byMonth.set(e.at.slice(0, 7), [...(byMonth.get(e.at.slice(0, 7)) ?? []), e]);
      for (const [month, added] of byMonth) {
        const target = monthFile(entry, root, month);
        await withFileLock(target, () => {
          const loaded = loadMonth(entry, target, true);
          assertWritable(target, loaded);
          const merged = [...loaded.entries, ...added].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
          writeMonth(entry, root, month, merged);
        });
      }
    },

    async upsert(entries) {
      requireMonths();
      const byMonth = new Map<string, Entry<E>[]>();
      for (const e of entries) byMonth.set(e.at.slice(0, 7), [...(byMonth.get(e.at.slice(0, 7)) ?? []), e]);
      for (const [month, added] of byMonth) {
        const target = monthFile(entry, root, month);
        await withFileLock(target, () => {
          const loaded = loadMonth(entry, target, true);
          assertWritable(target, loaded);
          const replaced = new Set(added.map(e => e.at));
          const merged = [...loaded.entries.filter(e => !replaced.has(e.at)), ...added].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
          writeMonth(entry, root, month, merged);
        });
      }
    },

    months() {
      requireMonths();
      return listMonths(entry, root);
    },

    entriesOf(month) {
      requireMonths();
      return loadMonth(entry, monthFile(entry, root, month)).entries as Entry<E>[];
    },

    summaryOf(month) {
      requireMonths();
      const doc = cachedLoad(summaryFile(entry, root, month), false, () => readJson(summaryFile(entry, root, month), looseDoc));
      return doc && 'summary' in doc ? (doc.summary as unknown) : null;
    },

    async summarize(month) {
      requireMonths();
      const target = monthFile(entry, root, month);
      await withFileLock(target, () => writeSummary(entry, root, month, loadMonth(entry, target, true).entries));
    },
  };
}

/**
 * Changes whenever a file of the dataset is written: derived from the modification time, size and inode of the value
 * file and every month file (a write renames a new file into place). `'0'` while nothing exists.
 */
export function datasetRevision(name: string, ws: string): string {
  const entry = entryFor(name);
  const root = scopeRoot(entry, ws);
  const files = [valueFile(entry, root)];
  if (entry.partition === 'month') for (const month of listMonths(entry, root)) files.push(monthFile(entry, root, month));
  const parts: string[] = [];
  for (const file of files) {
    try {
      const s = fs.statSync(file);
      parts.push(`${s.mtimeMs}:${s.size}:${s.ino}`);
    } catch {
      parts.push('-');
    }
  }
  if (parts.every(p => p === '-')) return '0';
  return createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 12);
}
