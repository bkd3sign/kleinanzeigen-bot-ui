import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { getOfflineDraft, isOfflineDraftId, OFFLINE_DRAFTS_DIR } from '@/lib/ads/offline-drafts';
import { pruneThumbnails } from '@/lib/images/thumbnails';
import { reasonOf } from '@/lib/log/reason';
import { prunePushState } from '@/lib/push/state';
import { allWorkspaces } from '@/lib/push/workspaces';

const TIMEZONE = 'Europe/Berlin';
const INCOMPLETE_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface CleanupReport {
  drafts: number;
  thumbs: number;
  pushState: number;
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
 * Daily housekeeping over every existing workspace: incomplete offline drafts, unused thumbnails, stale push
 * dedup entries. Each step runs in its own try/catch, so one broken workspace or step never stops the rest.
 */
export async function runDailyCleanup(now: Date = new Date()): Promise<CleanupReport> {
  const report: CleanupReport = { drafts: 0, thumbs: 0, pushState: 0, errors: 0 };
  const fail = (key: string) => (err: Error) => {
    report.errors++;
    console.warn(`[cleanup] ${key} failed: ${reasonOf(err)}`);
  };
  const steps: [keyof Omit<CleanupReport, 'errors'>, (ws: string) => number][] = [
    ['drafts', (ws) => purgeOfflineDrafts(ws, now, fail('drafts'))],
    ['thumbs', (ws) => pruneThumbnails(ws, now)],
    ['pushState', (ws) => prunePushState(ws, now)],
  ];
  for (const ws of allWorkspaces()) {
    if (!fs.existsSync(ws)) continue;
    for (const [key, step] of steps) {
      try {
        report[key] += step(ws);
      } catch (err) {
        fail(key)(err as Error);
      }
    }
  }
  console.log(`[cleanup] drafts=${report.drafts} thumbs=${report.thumbs} pushState=${report.pushState}`);
  return report;
}

const g = globalThis as unknown as { __cleanupCronStarted?: boolean };

/** Registers the 03:30 (Europe/Berlin) cleanup once per process (the hook can run again on HMR reloads in dev). */
export function startDailyCleanup(): void {
  if (g.__cleanupCronStarted) return;
  g.__cleanupCronStarted = true;
  cron.schedule('30 3 * * *', () => {
    runDailyCleanup().catch((err) => console.warn(`[cleanup] run failed: ${reasonOf(err)}`));
  }, { timezone: TIMEZONE });
}
