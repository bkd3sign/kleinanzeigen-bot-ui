import cron, { type ScheduledTask } from 'node-cron';
import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import type { Schedule, JobStatus, Job } from '@/types/bot';
import { startJob, recordSkippedJob, jobs } from '@/lib/bot/jobs';
import { BOT_DIR } from '@/lib/bot/runner';
import { validateBotCommand, ApiError } from '@/lib/security/validation';
import { checkPublishQuota, generalQuotaSnapshot, isQuotaStale, publishTargets, quotaFullMessage } from '@/lib/stats/quota';
import { countsAgainstQuota } from '@/lib/ads/quota-view';
import { submitPublish, rejectedLine } from '@/lib/publish-throttle/enqueue';
import { readPublishLimit } from '@/lib/publish-throttle/settings';
import { formatTimeBerlin } from '@/lib/format-date';
import { buildAdList, type ListedAd } from '@/lib/ads/ad-list';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { paidSkippedLine, quotaSkippedLine, maxAdsLine } from '@/lib/publish-throttle/lines';
import { isPublishCommand, isValidMaxAds } from '@/lib/bot/schedule-max-ads';
import { DEFAULT_SCHEDULES, hasNoOwner, isSystemSchedule } from '@/lib/bot/schedule-system';
import { rejectReasonOf } from '@/lib/publish-throttle/entries';
import { paidScheduledAds } from '@/lib/publish-throttle/fees';
import { initPublishThrottle, reevaluateQuota } from '@/lib/publish-throttle/runtime';
import { adsSelectorOfCommand } from '@/lib/bot/ads-selector';
import { syncLiveStatus } from '@/lib/stats/live-sync';
import { getUserWorkspace, loadUsers, isMultiUser } from '@/lib/yaml/users';
import type { SkipReason } from '@/lib/push/messages';
import { APP_TIMEZONE } from '@/lib/time-zone';

const SCHEDULES_FILE = path.join(BOT_DIR, 'schedules.yaml');

// Singleton via globalThis (survives HMR)
const globalScheduler = globalThis as unknown as {
  __schedulerTasks?: Map<string, ScheduledTask>;
  __schedulerInitialized?: boolean;
};
if (!globalScheduler.__schedulerTasks) {
  globalScheduler.__schedulerTasks = new Map();
}

const activeTasks: Map<string, ScheduledTask> = globalScheduler.__schedulerTasks;

/**
 * Load schedules from YAML file. Creates defaults if file doesn't exist.
 */
export function loadSchedules(): Schedule[] {
  if (!fs.existsSync(SCHEDULES_FILE)) {
    const defaults = structuredClone(DEFAULT_SCHEDULES);
    saveSchedules(defaults);
    return defaults;
  }

  try {
    const raw = fs.readFileSync(SCHEDULES_FILE, 'utf-8');
    const data = yaml.load(raw) as { schedules?: Schedule[] } | null;
    const saved = data?.schedules ?? [];

    // Add any system schedules that are missing (new defaults added after initial setup)
    const savedIds = new Set(saved.map((s) => s.id));
    const missing = DEFAULT_SCHEDULES.filter((d) => !savedIds.has(d.id));
    const merged = missing.length > 0 ? [...saved, ...missing] : saved;

    // Sort: system schedules in DEFAULT_SCHEDULES order, custom schedules at the end
    const systemOrder = new Map(DEFAULT_SCHEDULES.map((d, i) => [d.id, i]));
    const sorted = [...merged].sort((a, b) => {
      const ai = systemOrder.get(a.id) ?? Infinity;
      const bi = systemOrder.get(b.id) ?? Infinity;
      return ai - bi;
    });

    if (missing.length > 0) {
      // A failed backfill write must not be mistaken for an unreadable file below
      try { saveSchedules(sorted); } catch { /* next load retries */ }
    }

    return sorted;
  } catch {
    // Keep an unreadable file for recovery; the defaults are only written over a fresh copy.
    try { fs.renameSync(SCHEDULES_FILE, `${SCHEDULES_FILE}.broken`); } catch { /* keep going with defaults */ }
    return structuredClone(DEFAULT_SCHEDULES);
  }
}

/**
 * Save schedules to YAML file.
 */
export function saveSchedules(schedules: Schedule[]): void {
  const dir = path.dirname(SCHEDULES_FILE);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(
    SCHEDULES_FILE,
    yaml.dump({ schedules }, { flowLevel: -1, sortKeys: false }),
    'utf-8',
  );
}

/** The zone the cron expressions are read in: the app's own zone while the publish protection is on, the server's zone while it is off. */
function scheduleTimeZone(): string {
  return readPublishLimit().enabled ? APP_TIMEZONE : Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Next run time for a cron expression, computed by node-cron's own matcher so every valid
 * expression (steps, lists, ranges) works exactly as the scheduler fires it.
 */
export function getNextRun(cronExpr: string): string | undefined {
  if (!cron.validate(cronExpr)) return undefined;
  // createTask does not start the task; destroy it right away so it leaves the registry.
  const probe = cron.createTask(cronExpr, () => {}, { timezone: scheduleTimeZone() });
  try {
    return probe.getNextRuns(1)[0]?.toISOString();
  } finally {
    probe.destroy();
  }
}

/**
 * Get the workspace for a schedule based on its creator.
 * User schedules run in the user's workspace (BOT_DIR in single-user mode), system schedules in BOT_DIR.
 */
export function getWorkspaceForSchedule(schedule: Schedule): string {
  if (schedule.created_by && !hasNoOwner(schedule)) {
    return getUserWorkspace(schedule.created_by);
  }
  return BOT_DIR;
}

/** True when the schedule's creator still exists; a deleted user's schedules must not run. */
function creatorExists(schedule: Schedule): boolean {
  if (hasNoOwner(schedule)) return true;
  const users = loadUsers()?.users;
  return !users || users.some((u) => u.id === schedule.created_by);
}

/** A system schedule has no owner to run for while several users exist; only a user starting it by hand gives it one. */
function isOwnerlessSystemSchedule(schedule: Schedule, triggeredBy?: string): boolean {
  return hasNoOwner(schedule) && !triggeredBy && isMultiUser();
}

/**
 * Workspace for a run, or null when it must be skipped: the creator was deleted, the workspace is gone, or a system schedule would run in the
 * server root while several users exist. A system schedule started by a user runs in that user's own workspace.
 */
function runnableWorkspace(schedule: Schedule, triggeredBy?: string): string | null {
  if (!creatorExists(schedule)) {
    console.warn(`[Scheduler] Skipping schedule '${schedule.id}': creator '${schedule.created_by}' no longer exists`);
    return null;
  }
  if (isOwnerlessSystemSchedule(schedule, triggeredBy)) {
    console.warn(`[Scheduler] Skipping system schedule '${schedule.id}': it has no owner while several users exist`);
    return null;
  }
  const workspace = hasNoOwner(schedule) && triggeredBy ? getUserWorkspace(triggeredBy) : getWorkspaceForSchedule(schedule);
  if (fs.existsSync(workspace)) return workspace;
  console.warn(`[Scheduler] Skipping schedule '${schedule.id}': workspace missing (${workspace})`);
  return null;
}

/**
 * Start a schedule's job. A `publish` never posts ads that cost money (cars from 30.000 €, real estate beyond the free ones, …): they are left out and the
 * log says so. The rest goes through the publish queue like every other publish; with nothing started, a skipped job records why
 * (quota held or limit reached). Other commands are never checked.
 */
async function startScheduleJob(schedule: Schedule, workspace: string, userId: string): Promise<Job> {
  if (!isPublishCommand(schedule.command)) return startJob(schedule.command, workspace, userId, schedule.id);
  const run = { ads: adsSelectorOfCommand(schedule.command) };
  const listed = buildAdList(workspace, { migrate: false }).ads;
  const targets = publishTargets(workspace, run, listed);
  const log: string[] = [];

  const catalog = loadCatAttrsData();
  if (!catalog) log.push('[Gebühren] nicht geprüft – Kategoriekatalog fehlt');
  const paid = catalog ? paidScheduledAds(workspace, catalog, listed, targets) : [];
  const skip = new Set<ListedAd>(paid.map(({ ad }) => ad));
  if (paid.length > 0) {
    log.push(paidSkippedLine(paid));
    if (skip.size === targets.length) {
      return recordSkippedJob(schedule.command, workspace, userId, schedule.id, log.join('\n'), { kind: 'fees' });
    }
  }

  // Without the publish protection no brake holds the ads back: a full quota skips the general-quota ads here, as the schedule always did.
  if (catalog && !readPublishLimit().enabled) {
    const check = checkPublishQuota(workspace, run, listed);
    if (!check.ok && check.free === 0) {
      if (isQuotaStale(workspace)) {
        log.push('[Kontingent] Daten älter als 24 h – nicht geprüft');
      } else {
        const general = targets.filter((ad) => !skip.has(ad) && countsAgainstQuota(catalog, typeof ad.item.category === 'string' ? ad.item.category : null));
        for (const ad of general) skip.add(ad);
        log.push(`[Kontingent] ${general.length} ${general.length === 1 ? 'Anzeige' : 'Anzeigen'} in ${check.label} übersprungen – ${quotaFullMessage(check)}`);
        if (skip.size === targets.length) {
          // A skipped run starts no job that would refresh the numbers, so ask for fresh ones for the next run.
          syncLiveStatus(workspace).catch(() => {});
          const quotaOnly = paid.length === 0;
          return recordSkippedJob(
            schedule.command, workspace, userId, schedule.id,
            quotaOnly ? `[Kontingent] Veröffentlichen übersprungen – ${quotaFullMessage(check)}` : log.join('\n'),
            quotaOnly ? { kind: 'quota', used: check.used, limit: check.limit } : { kind: 'fees' },
          );
        }
      }
    }
  }

  // The per-run cap takes the first N of what is left in the bot's own order (it loads ad files sorted by their on-disk path), so a cut run and a
  // later run walk the same list. With the publish protection on, only ads the queue accepts take a slot; broken ones ride along so the
  // job log still names them. Ads already waiting in the queue inside those N are deduped by submitPublish and count toward N.
  const left = skip.size > 0 ? targets.filter((ad) => !skip.has(ad)) : targets;
  let files = skip.size > 0 ? left.map((ad) => ad.item.file) : undefined;
  if (isValidMaxAds(schedule.max_ads)) {
    const protectionOn = readPublishLimit().enabled;
    const broken = left.filter((ad) => protectionOn && rejectReasonOf(ad) !== null);
    const accepted = left.filter((ad) => !broken.includes(ad)).sort((a, b) => (a.abs < b.abs ? -1 : a.abs > b.abs ? 1 : 0));
    if (accepted.length > schedule.max_ads) {
      log.push(maxAdsLine(schedule.max_ads, accepted.length - schedule.max_ads));
      files = [...accepted.slice(0, schedule.max_ads), ...broken].map((ad) => ad.item.file);
    }
  }
  const tokens = schedule.command.split(/\s+/);
  const result = await submitPublish(workspace, userId, { ads: run.ads, files }, {
    feesConfirmed: false, source: 'schedule', scheduledBy: schedule.id, log: log.length > 0 ? log : undefined, listed,
    keepOld: tokens.includes('--keep-old'), verbose: tokens.includes('--verbose') || tokens.includes('-v'),
  });
  if (result.started) return result.started;

  const skipped = rejectedLine(result.rejected);
  const record = (message: string, reason: SkipReason): Job => recordSkippedJob(schedule.command, workspace, userId, schedule.id, [...log, ...(skipped ? [skipped] : []), message].join('\n'), reason);
  if (result.waitReason === 'quota') {
    // A skipped run starts no job that would refresh the numbers, so ask for fresh ones for the next run.
    syncLiveStatus(workspace).then(() => reevaluateQuota(workspace)).catch(() => {});
    const quota = generalQuotaSnapshot(workspace, listed);
    const used = quota?.used ?? 0;
    const limit = quota?.limit ?? 0;
    const resume = readPublishLimit().resumeAtPercent;
    return record(quotaSkippedLine(used, limit, resume), { kind: 'quota', used, limit });
  }
  // Nothing to publish at all, or every target was broken: no waiting ads, so no limit is involved.
  if (result.queued === 0 && result.alreadyQueued === 0) {
    return record(result.rejected.length > 0 ? '[Plan] Keine Anzeige veröffentlichbar' : '[Plan] Nichts zu veröffentlichen', { kind: 'nothing' });
  }
  const queuedText = `${result.added} ${result.added === 1 ? 'neue Anzeige' : 'neue Anzeigen'} eingereiht`;
  const when = result.nextStartAt ? ` – nächster Start ${formatTimeBerlin(result.nextStartAt)}` : result.waitReason === 'captcha' || result.waitReason === 'cancelled' || result.waitReason === 'failed' ? ' – Warteschlange angehalten' : '';
  return record(`[Limit] ${queuedText}${when}`, { kind: 'limit' });
}

/**
 * Execute a scheduled command and update schedule metadata.
 */
async function executeSchedule(schedule: Schedule): Promise<void> {
  // Re-validate command at execution time (defense-in-depth against tampered YAML)
  try {
    validateBotCommand(schedule.command);
  } catch {
    console.error(`[Scheduler] Blocked invalid command for schedule '${schedule.id}': ${schedule.command}`);
    return;
  }

  if (isOwnerlessSystemSchedule(schedule)) {
    const message = '[Plan] Systemplan übersprungen – bei mehreren Nutzern hat er keinen Besitzer. Als eigenen Plan anlegen oder von Hand starten.';
    recordSkippedJob(schedule.command, BOT_DIR, 'scheduler', schedule.id, message, { kind: 'no-owner' });
    return;
  }
  const workspace = runnableWorkspace(schedule);
  if (!workspace) return;
  const userId = schedule.created_by && !hasNoOwner(schedule) ? schedule.created_by : 'scheduler';
  let job;
  try {
    job = await startScheduleJob(schedule, workspace, userId);
  } catch (err) {
    // e.g. the per-user queue cap: skip this run instead of crashing the cron callback
    console.error(`[Scheduler] Could not start schedule '${schedule.id}': ${err instanceof Error ? err.message : String(err)}`);
    return;
  }

  // Update last_run on schedule
  const schedules = loadSchedules();
  const idx = schedules.findIndex((s) => s.id === schedule.id);
  if (idx !== -1) {
    schedules[idx].last_run = new Date().toISOString();
    schedules[idx].next_run = getNextRun(schedule.cron);

    // Track job completion to update last_status; ends when the job finishes or leaves the job list
    const checkInterval = setInterval(() => {
      const j = jobs.get(job.job_id);
      if (j && (j.status === 'running' || j.status === 'queued')) return;
      clearInterval(checkInterval);
      if (!j) return;
      const current = loadSchedules();
      const cidx = current.findIndex((s) => s.id === schedule.id);
      if (cidx !== -1) {
        current[cidx].last_status = j.status as JobStatus;
        saveSchedules(current);
      }
    }, 5000);
    checkInterval.unref?.();

    saveSchedules(schedules);
  }
}

/**
 * Register a single cron task for a schedule.
 */
function registerTask(schedule: Schedule): void {
  // Stop existing task if any
  const existing = activeTasks.get(schedule.id);
  if (existing) {
    existing.stop();
    activeTasks.delete(schedule.id);
  }

  if (!schedule.enabled) return;
  if (!cron.validate(schedule.cron)) return;

  const task = cron.schedule(schedule.cron, () => {
    executeSchedule(schedule).catch((err) => console.error(`[Scheduler] Run of schedule '${schedule.id}' failed: ${err instanceof Error ? err.message : String(err)}`));
  }, {
    timezone: scheduleTimeZone(),
  });

  activeTasks.set(schedule.id, task);
}

/**
 * Initialize the scheduler — load schedules and register all enabled cron tasks.
 * Safe to call multiple times (idempotent).
 */
export function initScheduler(): void {
  initPublishThrottle().catch((err) => console.warn('[Scheduler] Publish throttle start failed:', err instanceof Error ? err.message : String(err)));
  // Stop all existing tasks
  for (const [id, task] of activeTasks) {
    task.stop();
    activeTasks.delete(id);
  }

  const schedules = loadSchedules();

  for (const schedule of schedules) {
    // Update next_run
    if (schedule.enabled) {
      schedule.next_run = getNextRun(schedule.cron);
    }
    registerTask(schedule);
  }

  // Save with updated next_run times
  saveSchedules(schedules);

  if (!globalScheduler.__schedulerInitialized) {
    globalScheduler.__schedulerInitialized = true;
    const enabledCount = schedules.filter((s) => s.enabled).length;
    if (enabledCount > 0) {
      console.warn(`[Scheduler] ${enabledCount} Zeitplan${enabledCount > 1 ? 'e' : ''} aktiv`);
    }
  }
}

export type ScheduleUpdates = Partial<Pick<Schedule, 'name' | 'command' | 'cron' | 'enabled'>> & { max_ads?: number | null };

const EDITABLE_FIELDS = ['name', 'command', 'cron', 'enabled'] as const;

/** Copy only the editable fields; ownership and run metadata can never be set from outside. */
export function pickScheduleUpdates(input: unknown): ScheduleUpdates {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of EDITABLE_FIELDS) {
    const value = src[key];
    if (value === undefined) continue;
    if (key === 'enabled' ? typeof value === 'boolean' : typeof value === 'string') out[key] = value;
  }
  if (src.max_ads === null || isValidMaxAds(src.max_ads)) out.max_ads = src.max_ads;
  return out as ScheduleUpdates;
}

/**
 * Update a single schedule and re-register its cron task.
 */
export function updateSchedule(id: string, updates: ScheduleUpdates): Schedule | null {
  const schedules = loadSchedules();
  const idx = schedules.findIndex((s) => s.id === id);
  if (idx === -1) return null;

  const { max_ads: maxAds, ...rest } = pickScheduleUpdates(updates);
  const updated: Schedule = { ...schedules[idx], ...rest, id };
  if (maxAds !== undefined && maxAds !== null) updated.max_ads = maxAds;
  // The cap belongs to publish schedules only and is cleared with null.
  if (maxAds === null || !isPublishCommand(updated.command)) delete updated.max_ads;
  if (updated.enabled && updated.cron) {
    updated.next_run = getNextRun(updated.cron);
  } else {
    updated.next_run = undefined;
  }

  schedules[idx] = updated;
  saveSchedules(schedules);
  registerTask(updated);

  return updated;
}

/**
 * Add a new custom schedule.
 */
export function addSchedule(schedule: Omit<Schedule, 'id'>): Schedule {
  const schedules = loadSchedules();
  const id = `custom-${Date.now().toString(36)}`;
  const newSchedule: Schedule = {
    id,
    ...schedule,
    next_run: schedule.enabled ? getNextRun(schedule.cron) : undefined,
  };

  schedules.push(newSchedule);
  saveSchedules(schedules);
  registerTask(newSchedule);

  return newSchedule;
}

/**
 * Remove a schedule (system schedules can only be disabled).
 */
export function removeSchedule(id: string): boolean {
  const schedules = loadSchedules();
  const idx = schedules.findIndex((s) => s.id === id);
  if (idx === -1) return false;

  // Don't allow removing system schedules
  if (isSystemSchedule(schedules[idx])) return false;

  const existing = activeTasks.get(id);
  if (existing) {
    existing.stop();
    activeTasks.delete(id);
  }

  schedules.splice(idx, 1);
  saveSchedules(schedules);
  return true;
}

/**
 * Manually trigger a schedule immediately (outside its cron timing).
 */
export async function triggerSchedule(id: string, userId?: string): Promise<string | null> {
  const schedules = loadSchedules();
  const schedule = schedules.find((s) => s.id === id);
  if (!schedule) return null;

  // Re-validate at trigger time too: the stored command may be tampered or predate stricter rules
  try {
    validateBotCommand(schedule.command);
  } catch {
    throw new ApiError(400, 'Ungültiger Bot-Befehl');
  }

  const workspace = runnableWorkspace(schedule, userId);
  if (!workspace) return null;
  const job = await startScheduleJob(schedule, workspace, userId || schedule.created_by || 'scheduler');
  return job.job_id;
}

/**
 * Validate a cron expression.
 */
export function validateCron(expr: string): boolean {
  return cron.validate(expr);
}
