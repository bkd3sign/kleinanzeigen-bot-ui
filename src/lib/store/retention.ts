import path from 'path';
import { WINDOW_HOURS_VALUES } from '../publish-throttle/limits';
import type { DatasetEntry } from './types';
import { dataset, monthPartitions, monthPrunable, removeMonthGuarded, trimMonth } from './dataset';
import { REGISTRY } from './registry';
import { getSetting } from './settings';
import type { Group, Scope } from './types';

export interface RetentionSettings {
  ads: string;
  account: string;
}

export interface PruneReport {
  /** Month files deleted whole (relative to the scope root). */
  removedFiles: string[];
  /** Boundary months rewritten without their older entries. */
  trimmed: { file: string; removed: number }[];
  /** Entries dropped, over whole files and trims. */
  entriesRemoved: number;
}

const PERIOD = /^(\d+)([my])$/;

/**
 * Oldest moment still kept for a group; null when nothing expires. `fixed` never expires, `function` data
 * is bounded by its own floor from code (`ttlMs` on the entry), not by a setting.
 */
export function retentionCutoff(group: Group, now: Date, settings: RetentionSettings): Date | null {
  if (group === 'fixed' || group === 'function') return null;
  const m = PERIOD.exec(group === 'ads' ? settings.ads : settings.account);
  if (!m) return null;
  // Calendar subtraction with the day clamped to the target month (31 Mar - 1 month = 28/29 Feb, 29 Feb - 1 year = 28 Feb).
  const months = now.getUTCFullYear() * 12 + now.getUTCMonth() - Number(m[1]) * (m[2] === 'y' ? 12 : 1);
  const year = Math.floor(months / 12);
  const month = months - year * 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(year, month, Math.min(now.getUTCDate(), lastDay));
  return cutoff;
}

/** Shortest time publish-log entries must stay: the widest throttle window plus one hour of margin. */
export function publishLogFloorHours(): number {
  return Math.max(...WINDOW_HOURS_VALUES) + 1;
}

/** Settings and mode of one prune run. A dry run counts what would go and changes nothing. */
export interface PruneOptions {
  dryRun?: boolean;
  /** Periods to apply instead of the stored settings (to preview a shortening before it is saved). */
  settings?: Partial<RetentionSettings>;
}

/** Delete a month (or only count its entries in a dry run); returns the entries it held, null when the file is left alone (newer version or unreadable). */
async function dropMonth(name: string, entry: DatasetEntry<unknown>, root: string, month: string, dry: boolean): Promise<number | null> {
  if (!dry) return removeMonthGuarded(entry, root, month);
  return monthPrunable(entry, root, month) ? dataset(name, root).entriesOf(month).length : null;
}

/** Drop the entries of a month older than `cutoffIso` (or only count them in a dry run); returns how many. */
async function dropOlder(name: string, entry: DatasetEntry<unknown>, root: string, month: string, cutoffIso: string, dry: boolean): Promise<number> {
  if (!dry) return trimMonth(entry, root, month, cutoffIso);
  if (!monthPrunable(entry, root, month)) return 0;
  return dataset(name, root).entriesOf(month).filter(e => e.at < cutoffIso).length;
}

/** Keep only the newest `max` entries of a month-partitioned dataset: older months go whole, the boundary month is trimmed. */
async function pruneMax(name: string, root: string, max: number, report: PruneReport, dry: boolean): Promise<void> {
  const { entry, months } = monthPartitions(name, root);
  const ds = dataset(name, root);
  let kept = 0;
  for (const month of [...months].reverse()) {
    const file = path.join('.data', name, `${month}.json`);
    if (kept >= max) {
      const dropped = await dropMonth(name, entry, root, month, dry);
      if (dropped !== null) {
        report.entriesRemoved += dropped;
        report.removedFiles.push(file);
      }
      continue;
    }
    const entries = ds.entriesOf(month);
    if (kept + entries.length > max) {
      const removed = await dropOlder(name, entry, root, month, entries[entries.length - (max - kept)].at, dry);
      if (removed > 0) {
        report.entriesRemoved += removed;
        report.trimmed.push({ file, removed });
      }
      kept = max;
    } else {
      kept += entries.length;
    }
  }
}

/** Prune the month-partitioned datasets of one scope under `root`: whole months before the cutoff go, the boundary month is trimmed. */
async function pruneScope(root: string, scope: Scope, now: Date, options: PruneOptions = {}): Promise<PruneReport> {
  const report: PruneReport = { removedFiles: [], trimmed: [], entriesRemoved: 0 };
  const dry = options.dryRun === true;
  // Retention settings are global; the root is only a lookup anchor for user-scope settings files.
  const settings: RetentionSettings = {
    ads: options.settings?.ads ?? getSetting<string>(root, 'storage.retention.ads'),
    account: options.settings?.account ?? getSetting<string>(root, 'storage.retention.account'),
  };
  for (const { name, ttlMs, partition, group, scope: entryScope, keep } of REGISTRY) {
    if (partition !== 'month' || entryScope !== scope) continue;
    const cutoff = ttlMs !== undefined ? new Date(now.getTime() - ttlMs) : retentionCutoff(group, now, settings);
    if (cutoff) {
      const { entry, months } = monthPartitions(name, root);
      const cutoffIso = cutoff.toISOString();
      for (const month of months) {
        const [year, mon] = month.split('-').map(Number);
        const file = path.join('.data', name, `${month}.json`);
        if (Date.UTC(year, mon, 1) <= cutoff.getTime()) {
          const dropped = await dropMonth(name, entry, root, month, dry);
          if (dropped !== null) {
            report.entriesRemoved += dropped;
            report.removedFiles.push(file);
          }
        } else if (Date.UTC(year, mon - 1, 1) < cutoff.getTime()) {
          const removed = await dropOlder(name, entry, root, month, cutoffIso, dry);
          if (removed === 0) continue;
          report.entriesRemoved += removed;
          report.trimmed.push({ file, removed });
        }
      }
    }
    if (typeof keep === 'object' && keep.max !== undefined) await pruneMax(name, root, keep.max, report, dry);
  }
  return report;
}

/** Apply the retention settings to the user-scope datasets of one workspace. Entries go by date only. */
export function prune(ws: string, now: Date, options?: PruneOptions): Promise<PruneReport> {
  return pruneScope(ws, 'user', now, options);
}

/** Same for the datasets shared by the installation (scope `global`, kept under BOT_DIR). */
export function pruneGlobal(botDir: string, now: Date, options?: PruneOptions): Promise<PruneReport> {
  return pruneScope(botDir, 'global', now, options);
}
