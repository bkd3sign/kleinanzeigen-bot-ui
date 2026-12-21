import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { getOfflineDraft, isOfflineDraftId, OFFLINE_DRAFTS_DIR } from '@/lib/ads/offline-drafts';
import { pruneThumbnails } from '@/lib/images/thumbnails';
import { reasonOf } from '@/lib/log/reason';
import { prunePushState } from '@/lib/push/state';
import { allWorkspaces } from '@/lib/push/workspaces';
import { prunePublishLog } from '@/lib/publish-throttle/store';
import { APP_TIMEZONE } from '@/lib/time-zone';
import { valueFile } from '@/lib/store/dataset';
import { closeStatsDay } from '@/lib/store/ad-stats';
import { REGISTRY } from '@/lib/store/registry';
import { botDir } from '@/lib/store/file';
import { applyRetention } from '@/lib/store/retention-all';
import { refreshShared, refreshSize } from '@/lib/store/workspace-size';

const INCOMPLETE_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface CleanupReport {
  drafts: number;
  thumbs: number;
  pushState: number;
  orphans: number;
  /** History entries dropped because they outlived their retention period. */
  retention: number;
  errors: number;
}

/**
 * Deletes server drafts whose photo upload never finished (`complete: false`) and that are older than 7 days; complete drafts are never deleted.
 * Age is the folder mtime. A folder is deleted only if `draft.json` is missing (ENOENT) or readable and incomplete; any other read or
 * parse error keeps it and is reported through `onError`.
 */
export function purgeOfflineDrafts(ws: string, now: Date, onError: (err: Error) => void = () => {}): number {
  const root = path.join(ws, OFFLINE_DRAFTS_DIR);
  let entries: string[];
  try {
    entries = fs.readdirSync(root);
  } catch {
    return 0;
  }
  let deleted = 0;
  for (const entry of entries) {
    if (!isOfflineDraftId(entry)) continue;
    const dir = path.join(root, entry);
    try {
      let metaMissing = false;
      try {
        JSON.parse(fs.readFileSync(path.join(dir, 'draft.json'), 'utf8'));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
        metaMissing = true;
      }
      if (!metaMissing) {
        const draft = getOfflineDraft(ws, entry);
        if (!draft) throw new Error(`draft ${entry}: draft.json is not a valid draft`);
        if (draft.complete) continue;
      }
      if (now.getTime() - fs.statSync(dir).mtimeMs <= INCOMPLETE_DRAFT_MAX_AGE_MS) continue;
      fs.rmSync(dir, { recursive: true, force: true });
      deleted++;
    } catch (err) {
      onError(err as Error);
    }
  }
  return deleted;
}

/**
 * Publish-throttle leftovers of deleted users: log records of workspaces that no longer exist or have no user, and the queue
 * of a `users/<id>` folder that outlived its user. Never creates a folder; returns how many records and queues went.
 */
export async function purgeDeletedUserThrottleData(workspaces: string[]): Promise<number> {
  const live = new Set(workspaces.filter((ws) => fs.existsSync(ws)).map((ws) => path.resolve(ws)));
  let removed = await prunePublishLog((ws) => live.has(path.resolve(ws)));
  const usersRoot = path.join(process.env.BOT_DIR || process.cwd(), 'users');
  let folders: string[] = [];
  try {
    folders = fs.readdirSync(usersRoot);
  } catch {
    return removed;
  }
  const queue = REGISTRY.find((e) => e.name === 'publish-queue');
  if (!queue) return removed;
  const known = new Set(workspaces.map((ws) => path.resolve(ws)));
  for (const name of folders) {
    const folder = path.resolve(usersRoot, name);
    if (known.has(folder)) continue;
    // The dataset with its backup, plus the file the previous release read while the dataset still has one.
    const stored = valueFile(queue, folder);
    const files = [stored, `${stored}.bak`, ...(queue.legacy?.file ? [path.join(folder, queue.legacy.file)] : [])].filter((file) => fs.existsSync(file));
    if (files.length === 0) continue;
    for (const file of files) fs.rmSync(file, { force: true });
    removed++;
  }
  return removed;
}

/**
 * Daily housekeeping over every existing workspace: incomplete offline drafts, unused thumbnails, stale push
 * dedup entries, history past its retention period, and a fresh size measurement for the storage overview.
 * Each step runs in its own try/catch, so one broken workspace or step never stops the rest.
 */
export async function runDailyCleanup(now: Date = new Date()): Promise<CleanupReport> {
  const report: CleanupReport = { drafts: 0, thumbs: 0, pushState: 0, orphans: 0, retention: 0, errors: 0 };
  const fail = (key: string) => (err: Error) => {
    report.errors++;
    console.warn(`[cleanup] ${key} failed: ${reasonOf(err)}`);
  };
  const steps: [keyof Omit<CleanupReport, 'errors' | 'orphans' | 'retention'>, (ws: string) => number | Promise<number>][] = [
    ['drafts', (ws) => purgeOfflineDrafts(ws, now, fail('drafts'))],
    ['thumbs', (ws) => pruneThumbnails(ws, now)],
    ['pushState', (ws) => prunePushState(ws, now)],
  ];
  const workspaces = allWorkspaces();
  try {
    report.orphans += await purgeDeletedUserThrottleData(workspaces);
  } catch (err) {
    fail('orphans')(err as Error);
  }
  for (const ws of workspaces) {
    if (!fs.existsSync(ws)) continue;
    for (const [key, step] of steps) {
      try {
        report[key] += await step(ws);
      } catch (err) {
        fail(key)(err as Error);
      }
    }
    // The ad history's finished day goes into its month file even when no sync followed it.
    try {
      await closeStatsDay(ws, now);
    } catch (err) {
      fail('stats')(err as Error);
    }
  }
  try {
    const totals = await applyRetention(now);
    report.retention += totals.entriesRemoved;
    report.errors += totals.errors;
  } catch (err) {
    fail('retention')(err as Error);
  }
  // Measured after the pruning, so the overview shows the state the cleanup left.
  for (const ws of workspaces) {
    if (fs.existsSync(ws)) await refreshSize(ws);
  }
  await refreshShared(botDir());
  console.log(`[cleanup] drafts=${report.drafts} thumbs=${report.thumbs} pushState=${report.pushState} orphans=${report.orphans} retention=${report.retention}`);
  return report;
}

const g = globalThis as unknown as { __cleanupCronStarted?: boolean };

/** Registers the 03:30 (Europe/Berlin) cleanup once per process (the hook can run again on HMR reloads in dev). */
export function startDailyCleanup(): void {
  if (g.__cleanupCronStarted) return;
  g.__cleanupCronStarted = true;
  cron.schedule('30 3 * * *', () => {
    runDailyCleanup().catch((err) => console.warn(`[cleanup] run failed: ${reasonOf(err)}`));
  }, { timezone: APP_TIMEZONE });
}
