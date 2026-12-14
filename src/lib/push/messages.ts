import type { Job, JobStatus } from '@/types/bot';
import path from 'path';
import { reasonOf } from '@/lib/log/reason';
import { getUserWorkspace, isMultiUser } from '@/lib/yaml/users';
import { notify } from './send';
import { otherAdminWorkspaces, ownerLabel, adminWorkspaces } from './workspaces';
import type { PushMessage } from './types';
import { formatTimeBerlin } from '@/lib/format-date';

/** Why the scheduler left a run out (structured, so the push copy never parses a log line). */
export type SkipReason = { kind: 'quota'; used: number; limit: number } | { kind: 'limit' } | { kind: 'nothing' } | { kind: 'fees' } | { kind: 'no-owner' };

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
      if (job.pause_reason === 'payment') {
        return { type: 'action_required', title: 'Bot braucht dich', body: `Kleinanzeigen verlangt eine Bezahlung – der Lauf „${job.command}“ wartet im Bot-Browser`, url: '/jobs', tag, actions: OPEN_JOB, bypassQuiet: true };
      }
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

/** A scheduled run that never started because the user has to act (paid ads, no owner): reported like a failed job. */
export function skippedRunMessage(job: Job, reason: Extract<SkipReason, { kind: 'fees' | 'no-owner' }>): PushMessage {
  const body = reason.kind === 'fees'
    ? 'Lauf startete nicht – die Anzeige kostet Gebühren und braucht deine Bestätigung'
    : 'Lauf startete nicht – der Systemplan hat bei mehreren Nutzern keinen Besitzer';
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

/**
 * Push for a scheduled run the scheduler skipped. Never goes through `notifyJobStatus` (the job never ran).
 * Quota and limit skips need no action from the user and send nothing.
 */
export function notifySkippedRun(job: Job, reason: SkipReason): void {
  if (reason.kind === 'quota' || reason.kind === 'limit' || reason.kind === 'nothing') return;
  notifyOwnerAndAdmins(job, skippedRunMessage(job, reason));
}

/** Title and body of a stop push: short, because iOS truncates both. */
interface StopText { title: string; body: string }

const CAPTCHA_TITLE = 'Captcha erkannt';
/** The captcha text while an automatic resume is pending (`resumeAt`, ISO): says when the queue goes on by itself. */
const captchaText = (resumeAt?: string): StopText => (resumeAt
  ? { title: CAPTCHA_TITLE, body: `Pause bis ${formatTimeBerlin(resumeAt)} – oder in Chrome lösen und fortsetzen.` }
  : { title: CAPTCHA_TITLE, body: 'Veröffentlichen gestoppt – in Chrome lösen und fortsetzen.' });
const STOPPED = 'Veröffentlichen gestoppt';
const FAILED_STOP_TEXT: Record<'login' | 'repeated' | 'payment', StopText> = {
  login: { title: STOPPED, body: 'Anmeldung nötig – prüfen und fortsetzen.' },
  repeated: { title: STOPPED, body: '3 Läufe ohne Erfolg – Job-Log prüfen.' },
  payment: { title: STOPPED, body: 'Kleinanzeigen verlangt eine Zahlung.' },
};

/**
 * An action push to the owners of `workspaces` plus an alert copy for the admins among the others; best effort, never into the job flow.
 * Stops that need the user at once bypass quiet hours; the quota pushes (`defer`) wait for the end of a device's quiet window instead (the latest per
 * account wins, see `PushMessage.deferKey`). `text` may depend on the receiving owner (the captcha pause ends at its own time per account).
 */
function notifyStop(
  workspace: string, workspaces: string[], text: StopText | ((owner: string) => StopText), tag: string,
  extra: Pick<PushMessage, 'bypassQuiet' | 'deferKey' | 'deferCheck'> = { bypassQuiet: true },
): void {
  const textOf = typeof text === 'function' ? text : () => text;
  const base: Omit<PushMessage, 'title' | 'body'> = { type: 'action_required', url: '/jobs', tag, actions: OPEN_JOB, ...extra };
  try {
    const owners = new Set([workspace, ...workspaces].map((w) => path.resolve(w)));
    for (const owner of owners) {
      notify(owner, { ...base, ...textOf(owner) });
    }
    for (const admin of adminWorkspaces()) {
      if (!owners.has(admin)) {
        const t = textOf(path.resolve(workspace));
        notify(admin, { ...base, type: 'others_alerts', title: `${ownerLabel(workspace)}: ${t.title}`, body: t.body });
      }
    }
  } catch (err) {
    console.warn('[push] stop notification:', reasonOf(err));
  }
}

/**
 * Push for a publish queue stopped by a captcha: the account's owner (and, in shared scope, the owners of every account the stop holds) plus the
 * admins, who get it as an alert copy of someone else's account. The caller sends it once per stop. `resumeAt` gives the time (ISO) the queue
 * of an account goes on by itself, when a cooldown is pending.
 */
export function notifyCaptchaStop(workspace: string, affected: string[] = [], resumeAt?: (workspace: string) => string | undefined): void {
  notifyStop(workspace, affected, (owner) => captchaText(resumeAt?.(owner)), 'publish-captcha-stop');
}

/** Push for one account's publish queue stopped because the bot needs the user (`login`) or several runs in a row failed (`repeated`); once per stop. */
export function notifyPublishFailedStop(workspace: string, kind: keyof typeof FAILED_STOP_TEXT = 'login'): void {
  notifyStop(workspace, [], FAILED_STOP_TEXT[kind], 'publish-failed-stop');
}

const quotaKey = (workspace: string): string => `publish-quota:${path.resolve(workspace)}`;

/**
 * Push for one account's publish queue stopped because the general quota is full; once per stop. Inside a device's quiet window it waits for the end
 * and is dropped then if the stop no longer holds.
 */
export function notifyQuotaStop(workspace: string, used: number, limit: number): void {
  notifyStop(workspace, [], { title: 'Kontingent voll', body: `${used} von ${limit} genutzt – Anzeigen warten.` }, 'publish-quota-stop', {
    bypassQuiet: false, deferKey: quotaKey(workspace), deferCheck: { kind: 'quota-stop', workspace: path.resolve(workspace) },
  });
}

/** Push for a quota stop that lifted because slots are free again; once per resume. Inside quiet hours it replaces a deferred stop of the account. */
export function notifyQuotaResume(workspace: string, used: number, limit: number): void {
  notifyStop(workspace, [], { title: 'Kontingent frei', body: `${used} von ${limit} – Veröffentlichen läuft weiter.` }, 'publish-quota-resume', {
    bypassQuiet: false, deferKey: quotaKey(workspace),
  });
}
