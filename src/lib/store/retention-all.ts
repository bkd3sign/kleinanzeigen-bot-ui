import fs from 'fs';
import { allWorkspaces } from '@/lib/push/workspaces';
import { reasonOf } from '@/lib/log/reason';
import { botDir } from './file';
import { prune, pruneGlobal, type PruneOptions, type RetentionSettings } from './retention';
import { getSetting } from './settings';

/** The retention periods the admin picked: one for ad history, one for account and system data. */
export function currentRetention(): RetentionSettings {
  const root = botDir();
  return {
    ads: getSetting<string>(root, 'storage.retention.ads'),
    account: getSetting<string>(root, 'storage.retention.account'),
  };
}

export interface RetentionTotals {
  /** Entries dropped over all workspaces and the shared datasets. */
  entriesRemoved: number;
  /** Month files deleted whole. */
  filesRemoved: number;
  /** Workspaces or steps that failed; the others were still handled. */
  errors: number;
}

/**
 * One retention pass over every workspace plus the shared datasets. A broken workspace is reported and skipped, so
 * the rest is still handled. With `dryRun` nothing changes and the totals are what a real pass would remove.
 */
async function pass(now: Date, options: PruneOptions): Promise<RetentionTotals> {
  const totals: RetentionTotals = { entriesRemoved: 0, filesRemoved: 0, errors: 0 };
  const add = (r: { entriesRemoved: number; removedFiles: string[] }) => {
    totals.entriesRemoved += r.entriesRemoved;
    totals.filesRemoved += r.removedFiles.length;
  };
  for (const ws of allWorkspaces()) {
    if (!fs.existsSync(ws)) continue;
    try {
      add(await prune(ws, now, options));
    } catch (err) {
      totals.errors++;
      console.warn(`[cleanup] retention failed: ${reasonOf(err as Error)}`);
    }
  }
  try {
    add(await pruneGlobal(botDir(), now, options));
  } catch (err) {
    totals.errors++;
    console.warn(`[cleanup] retention failed: ${reasonOf(err as Error)}`);
  }
  return totals;
}

/** What a pass with `settings` (default: the stored ones) would remove; nothing is changed. */
export function previewRetention(now: Date, settings?: Partial<RetentionSettings>): Promise<RetentionTotals> {
  return pass(now, { dryRun: true, settings });
}

/** Apply the stored retention periods now. */
export function applyRetention(now: Date): Promise<RetentionTotals> {
  return pass(now, {});
}
