import cron, { type ScheduledTask } from 'node-cron';
import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import type { Schedule, JobStatus, Job } from '@/types/bot';
import type { Catalog } from '@/types/catalog';
import type { FeeNotice } from '@/lib/ads/fee-rules';
import { startJob, recordSkippedJob, jobs } from '@/lib/bot/jobs';
import { BOT_DIR } from '@/lib/bot/runner';
import { validateBotCommand, ApiError } from '@/lib/security/validation';
import { planPublishQuota, publishTargets, adFilePath, isQuotaStale, quotaFullMessage } from '@/lib/stats/quota';
import { buildAdList, type ListedAd } from '@/lib/ads/ad-list';
import { loadCatAttrsData } from '@/lib/ads/normalize-attributes';
import { feeStopsOf, feeStopsText, ruleNoticeOf, type PostedListing } from '@/lib/ka/fee-check';
import { isOnlineOnKA } from '@/lib/ads/status';
import { currentStats } from '@/lib/stats/current-stats';
import { loadStats } from '@/lib/stats/stats-fetcher';
import { adsSelectorOfCommand } from '@/lib/bot/ads-selector';
import { syncLiveStatus } from '@/lib/stats/live-sync';
import { getUserWorkspace, loadUsers, isMultiUser } from '@/lib/yaml/users';
import type { SkipReason } from '@/lib/push/messages';

const SCHEDULES_FILE = path.join(BOT_DIR, 'schedules.yaml');

// Default schedules — created on first load if file doesn't exist.
// New entries here are backfilled into existing installations by loadSchedules().
const DEFAULT_SCHEDULES: Schedule[] = [
  {
    id: 'publish-new',
    name: 'Neue Anzeigen veröffentlichen',
    command: 'publish --ads=new',
    cron: '0 6 * * *',
    enabled: false,
    created_by: 'system',
  },
  {
    id: 'publish-due',
    name: 'Fällige Anzeigen veröffentlichen',
    command: 'publish --ads=due',
    cron: '0 6 * * *',
    enabled: false,
    created_by: 'system',
  },
  {
    id: 'update-all',
    name: 'Alle Anzeigen aktualisieren',
    command: 'update --ads=all',
    cron: '0 8 * * 1',
    enabled: false,
    created_by: 'system',
  },
  {
    id: 'download-new',
    name: 'Neue Anzeigen herunterladen',
    command: 'download --ads=new',
    cron: '0 6 * * *',
    enabled: false,
    created_by: 'system',
  },
  {
    id: 'verify',
    name: 'Anzeigen prüfen',
    command: 'verify --verbose',
    cron: '0 8 * * 6',
    enabled: false,
    created_by: 'system',
  },
];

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

const SCHEDULE_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * Next run time for a cron expression, computed by node-cron's own matcher so every valid
 * expression (steps, lists, ranges) works exactly as the scheduler fires it.
 */
export function getNextRun(cronExpr: string): string | undefined {
  if (!cron.validate(cronExpr)) return undefined;
  // createTask does not start the task; destroy it right away so it leaves the registry.
  const probe = cron.createTask(cronExpr, () => {}, { timezone: SCHEDULE_TIMEZONE });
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
  if (schedule.created_by && schedule.created_by !== 'system') {
    return getUserWorkspace(schedule.created_by);
  }
  return BOT_DIR;
}

/** True when the schedule's creator still exists; a deleted user's schedules must not run. */
function creatorExists(schedule: Schedule): boolean {
  if (!schedule.created_by || schedule.created_by === 'system') return true;
  const users = loadUsers()?.users;
  return !users || users.some((u) => u.id === schedule.created_by);
}

/** A system schedule has no owner to run for while several users exist; only a user starting it by hand gives it one. */
function isOwnerlessSystemSchedule(schedule: Schedule, triggeredBy?: string): boolean {
  const isSystem = !schedule.created_by || schedule.created_by === 'system';
  return isSystem && !triggeredBy && isMultiUser();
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
  const isSystem = !schedule.created_by || schedule.created_by === 'system';
  const workspace = isSystem && triggeredBy ? getUserWorkspace(triggeredBy) : getWorkspaceForSchedule(schedule);
  if (fs.existsSync(workspace)) return workspace;
  console.warn(`[Scheduler] Skipping schedule '${schedule.id}': workspace missing (${workspace})`);
  return null;
}

/**
 * Ads of an unattended publish that cost money by the rules (a scheduled run decides alone, no live question). Local estimates (real estate and
 * vehicles beyond the free count) count too; the run's own ads count for each other in the targets' order, so two new garages with one free slot stop the second.
 */
function paidScheduledAds(workspace: string, catalog: Catalog, listed: ListedAd[], targets: ListedAd[]) {
  const items = listed.map((ad) => ad.item);
  const stats = loadStats(workspace);
  const online = currentStats(stats);
  const notices: Record<string, FeeNotice> = {};
  const posted: PostedListing[] = [];
  for (const { item } of targets) {
    const notice = ruleNoticeOf(catalog, items, stats, { category: item.category, price: item.price, file: item.file }, null, posted);
    if (notice) notices[item.file] = notice;
    if (!notice || notice.reason === 'quota-full') {
      // A due republish replaces its own online listing; anything else is one more ad online.
      posted.push({ category: typeof item.category === 'string' ? item.category : '', adds: !isOnlineOnKA(item, online) });
    }
  }
  return feeStopsOf(targets, notices, { estimates: true });
}

/**
 * Start a schedule's job. A `publish` never posts ads that cost money (cars from 30.000 €, real estate beyond the free ones, …) and, while the
 * consumer-goods bucket is full, none of its ads: the run is narrowed to the rest (partial-publish `files`), its log says what was left out, and with
 * nothing left a warning job records why. Quota numbers older than a day are not trusted (goods go ahead); a run skipped completely for the quota asks for fresh numbers. Other commands are never checked.
 */
function startScheduleJob(schedule: Schedule, workspace: string, userId: string): Job {
  if (schedule.command.split(/\s+/)[0] !== 'publish') return startJob(schedule.command, workspace, userId, schedule.id);
  const run = { ads: adsSelectorOfCommand(schedule.command) };
  const listed = buildAdList(workspace, { migrate: false }).ads;
  const targets = publishTargets(workspace, run, listed);
  const skip = new Set<ListedAd>();
  const log: string[] = [];

  const catalog = loadCatAttrsData();
  if (!catalog) log.push('[Gebühren] nicht geprüft – Kategoriekatalog fehlt');
  const paid = catalog ? paidScheduledAds(workspace, catalog, listed, targets) : [];
  if (paid.length > 0) {
    for (const { ad } of paid) skip.add(ad);
    log.push(`[Gebühren] ${paid.length === 1 ? '1 Anzeige' : `${paid.length} Anzeigen`} übersprungen – ${paid.length === 1 ? 'kostet' : 'kosten'} bei Kleinanzeigen Geld: ${feeStopsText(paid)}`);
  }

  const plan = planPublishQuota(workspace, run, listed);
  const { check } = plan;
  let quotaSkipped = false;
  if (!check.ok && check.free === 0) {
    if (isQuotaStale(workspace)) {
      log.push('[Kontingent] Daten älter als 24 h – nicht geprüft');
    } else {
      for (const ad of plan.general) skip.add(ad);
      quotaSkipped = true;
      const left = plan.general.length;
      log.push(`[Kontingent] ${left} ${left === 1 ? 'Anzeige' : 'Anzeigen'} in Waren übersprungen – ${quotaFullMessage(check)}`);
    }
  }

  if (skip.size === 0) {
    return log.length > 0 ? startJob(schedule.command, workspace, userId, schedule.id, false, { log }) : startJob(schedule.command, workspace, userId, schedule.id);
  }
  // At a full quota only the ads outside the goods bucket go on (`plan.others`): goods a queued or running job already
  // covers are not in `plan.general`, but must not be posted a second time either.
  const files = (quotaSkipped ? plan.others : targets).filter((ad) => !skip.has(ad)).map((ad) => adFilePath(workspace, ad));
  if (files.length === 0) {
    // A skipped run starts no job that would refresh the numbers, so ask for fresh ones for the next run.
    if (quotaSkipped) syncLiveStatus(workspace).catch(() => {});
    const quotaOnly = paid.length === 0 && !check.ok;
    const message = quotaOnly ? `[Kontingent] Veröffentlichen übersprungen – ${quotaFullMessage(check)}` : log.join('\n');
    // Both reasons at once count as fees: the user has to confirm those, a full quota only waits.
    const reason: SkipReason = quotaOnly ? { kind: 'quota', used: check.used, limit: check.limit } : { kind: 'fees' };
    return recordSkippedJob(schedule.command, workspace, userId, schedule.id, message, reason);
  }
  return startJob(schedule.command, workspace, userId, schedule.id, false, { files, log });
}

/**
 * Execute a scheduled command and update schedule metadata.
 */
function executeSchedule(schedule: Schedule): void {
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
  const userId = schedule.created_by && schedule.created_by !== 'system' ? schedule.created_by : 'scheduler';
  let job;
  try {
    job = startScheduleJob(schedule, workspace, userId);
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
    executeSchedule(schedule);
  }, {
    timezone: SCHEDULE_TIMEZONE,
  });

  activeTasks.set(schedule.id, task);
}

/**
 * Initialize the scheduler — load schedules and register all enabled cron tasks.
 * Safe to call multiple times (idempotent).
 */
export function initScheduler(): void {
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

export type ScheduleUpdates = Partial<Pick<Schedule, 'name' | 'command' | 'cron' | 'enabled'>>;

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
  return out as ScheduleUpdates;
}

/**
 * Update a single schedule and re-register its cron task.
 */
export function updateSchedule(id: string, updates: ScheduleUpdates): Schedule | null {
  const schedules = loadSchedules();
  const idx = schedules.findIndex((s) => s.id === id);
  if (idx === -1) return null;

  const updated = { ...schedules[idx], ...pickScheduleUpdates(updates), id };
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
 * Remove a custom schedule (built-in schedules can only be disabled).
 */
export function removeSchedule(id: string): boolean {
  const schedules = loadSchedules();
  const idx = schedules.findIndex((s) => s.id === id);
  if (idx === -1) return false;

  // Don't allow removing built-in schedules
  if (!id.startsWith('custom-')) return false;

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
export function triggerSchedule(id: string, userId?: string): string | null {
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
  const job = startScheduleJob(schedule, workspace, userId || schedule.created_by || 'scheduler');
  return job.job_id;
}

/**
 * Validate a cron expression.
 */
export function validateCron(expr: string): boolean {
  return cron.validate(expr);
}
