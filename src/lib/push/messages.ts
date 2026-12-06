import type { Job, JobStatus } from '@/types/bot';
import path from 'path';
import { reasonOf } from '@/lib/log/reason';
import { getUserWorkspace, isMultiUser } from '@/lib/yaml/users';
import { notify } from './send';
import { otherAdminWorkspaces, ownerLabel, adminWorkspaces } from './workspaces';
import type { PushMessage } from './types';

/** Why the scheduler left a run out (structured, so the push copy never parses a log line). */
export type SkipReason = { kind: 'quota'; used: number; limit: number } | { kind: 'fees' } | { kind: 'no-owner' };

const OPEN_JOB = [{ action: 'open-job', title: 'Job öffnen', url: '/jobs' }];
const JOB_LOG = [{ action: 'job-log', title: 'Job-Log', url: '/jobs' }];

/**
 * The push for a job reaching `status`, or null when that status is no reason to bother the user.
 * The body names the command only, never ad titles.
 */
export function jobPushMessage(job: Job, status: JobStatus): PushMessage | null {
  const tag = `job-${job.job_id}`;
  switch (status) {
    case 'mfa_required':
      return { type: 'action_required', title: 'Bot braucht dich', body: `MFA-Code nötig – der Lauf „${job.command}“ wartet auf dich`, url: '/jobs', tag, actions: OPEN_JOB, bypassQuiet: true };
    case 'login_required':
    case 'waiting_for_user':
      return { type: 'action_required', title: 'Bot braucht dich', body: `Login im Bot-Browser bestätigen – der Lauf „${job.command}“ wartet`, url: '/jobs', tag, actions: OPEN_JOB, bypassQuiet: true };
    case 'failed':
      return { type: 'job_failed', title: 'Job fehlgeschlagen', body: `„${job.command}“ ist gescheitert – Details im Job-Log unter „Jobs“`, url: '/jobs', tag, actions: JOB_LOG };
    case 'completed':
      return { type: 'job_completed', title: 'Job abgeschlossen', body: `„${job.command}“ ist fertig – ohne Fehler`, url: '/jobs', tag };
    case 'completed_with_errors':
      return { type: 'job_completed', title: 'Job abgeschlossen', body: `„${job.command}“ ist fertig – einzelne Schritte sind fehlgeschlagen`, url: '/jobs', tag };
    default:
      return null;
  }
}

/** A scheduled run that never started (full quota, paid ads): reported like a failed job. */
export function skippedRunMessage(job: Job, reason: SkipReason): PushMessage {
  let body: string;
  switch (reason.kind) {
    case 'quota': body = `Lauf startete nicht – Kontingent voll (${reason.used} von ${reason.limit} genutzt)`; break;
    case 'fees': body = 'Lauf startete nicht – die Anzeige kostet Gebühren und braucht deine Bestätigung'; break;
    case 'no-owner': body = 'Lauf startete nicht – der Systemplan hat bei mehreren Nutzern keinen Besitzer'; break;
  }
  return {
    type: 'job_failed',
    title: 'Geplanter Lauf übersprungen',
    body,
    url: '/jobs',
    tag: `job-${job.job_id}`,
    actions: JOB_LOG,
  };
}

/** True for jobs that run in the bot dir itself (diagnose, create-config, update-check) while users have their own workspaces. */
function isSystemJobInMultiUser(ws: string): boolean {
  const botDir = path.resolve(process.env.BOT_DIR || process.cwd());
  return path.resolve(ws) === botDir && isMultiUser();
}

/**
 * The message to the job owner's devices plus, in multi-user mode, a copy to the other admins (type `others_alerts`) for alerts only.
 * System jobs have no workspace of their own with devices: they go to the starting user and to every admin as their own jobs.
 * Best effort: a push problem (e.g. an unreadable users.yaml) never reaches the job flow.
 */
function notifyOwnerAndAdmins(job: Job, msg: PushMessage): void {
  try {
    if (isSystemJobInMultiUser(job.workspace)) {
      const targets = new Set<string>(adminWorkspaces());
      if (job.user_id) targets.add(path.resolve(getUserWorkspace(job.user_id)));
      for (const target of targets) notify(target, msg);
      return;
    }
    const ws = job.workspace;
    notify(ws, msg);
    if (msg.type !== 'action_required' && msg.type !== 'job_failed') return;
    for (const admin of otherAdminWorkspaces(ws)) {
      notify(admin, { ...msg, type: 'others_alerts', title: `${ownerLabel(ws)}: ${msg.title}` });
    }
  } catch (err) {
    console.warn('[push] job notification:', reasonOf(err));
  }
}

// Output arrives in many chunks: remember what already went out per job, status and attempt.
const g = globalThis as unknown as { __pushJobNotified?: Set<string> };
const MAX_REMEMBERED = 2000;

function firstTime(key: string): boolean {
  const seen = (g.__pushJobNotified ??= new Set());
  if (seen.has(key)) return false;
  seen.add(key);
  if (seen.size > MAX_REMEMBERED) seen.delete(seen.values().next().value as string);
  return true;
}

/** Push for a job that reached `status` (passed explicitly: at MFA detection `job.status` is still `running`). Once per job_id + status + attempt. */
export function notifyJobStatus(job: Job, status: JobStatus): void {
  const msg = jobPushMessage(job, status);
  if (!msg || !firstTime(`${job.job_id}:${status}:${job.retry_count ?? 0}`)) return;
  notifyOwnerAndAdmins(job, msg);
}

/** Push for a scheduled run the scheduler skipped. Never goes through `notifyJobStatus` (the job never ran). */
export function notifySkippedRun(job: Job, reason: SkipReason): void {
  notifyOwnerAndAdmins(job, skippedRunMessage(job, reason));
}
