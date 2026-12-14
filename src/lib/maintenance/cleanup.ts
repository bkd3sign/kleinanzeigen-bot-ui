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

const INCOMPLETE_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface CleanupReport {
  drafts: number;
  thumbs: number;
  pushState: number;
  orphans: number;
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
 * Publish-throttle leftovers of deleted users: log records of workspaces that no longer exist or have no user, and the queue file
 * of a `users/<id>` folder that outlived its user. Never creates a folder; returns how many records and files went.
 */
export function purgeDeletedUserThrottleData(workspaces: string[]): number {
  const live = new Set(workspaces.filter((ws) => fs.existsSync(ws)).map((ws) => path.resolve(ws)));
  let removed = prunePublishLog((ws) => live.has(path.resolve(ws)));
  const usersRoot = path.join(process.env.BOT_DIR || process.cwd(), 'users');
  let folders: string[] = [];
  try {
    folders = fs.readdirSync(usersRoot);
  } catch {
    return removed;
  }
  const known = new Set(workspaces.map((ws) => path.resolve(ws)));
  for (const name of folders) {
    const folder = path.resolve(usersRoot, name);
    if (known.has(folder)) continue;
    const queue = path.join(folder, '.temp', 'publish-queue.json');
    if (!fs.existsSync(queue)) continue;
    fs.rmSync(queue, { force: true });
    removed++;
  }
  return removed;
}

/**
 * Daily housekeeping over every existing workspace: incomplete offline drafts, unused thumbnails, stale push
 * dedup entries. Each step runs in its own try/catch, so one broken workspace or step never stops the rest.
 */
export async function runDailyCleanup(now: Date = new Date()): Promise<CleanupReport> {
  const report: CleanupReport = { drafts: 0, thumbs: 0, pushState: 0, orphans: 0, errors: 0 };
  const fail = (key: string) => (err: Error) => {
    report.errors++;
    console.warn(`[cleanup] ${key} failed: ${reasonOf(err)}`);
  };
  const steps: [keyof Omit<CleanupReport, 'errors' | 'orphans'>, (ws: string) => number][] = [
    ['drafts', (ws) => purgeOfflineDrafts(ws, now, fail('drafts'))],
    ['thumbs', (ws) => pruneThumbnails(ws, now)],
    ['pushState', (ws) => prunePushState(ws, now)],
  ];
  const workspaces = allWorkspaces();
  try {
    report.orphans += purgeDeletedUserThrottleData(workspaces);
  } catch (err) {
    fail('orphans')(err as Error);
  }
  for (const ws of workspaces) {
    if (!fs.existsSync(ws)) continue;
    for (const [key, step] of steps) {
      try {
        report[key] += step(ws);
      } catch (err) {
        fail(key)(err as Error);
      }
    }
  }
  console.log(`[cleanup] drafts=${report.drafts} thumbs=${report.thumbs} pushState=${report.pushState} orphans=${report.orphans}`);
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
