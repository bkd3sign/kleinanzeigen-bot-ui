import type { ListedAd } from '@/lib/ads/ad-list';
import type { QueueState, QueueStop } from '@/types/publish-throttle';
import { accountInputs } from './accounts';
import { captchaHeld, captchaResumeAt, planRelease, sortQueue, type Release } from './plan';
import { holdEnd } from './runtime';
import { readPublishLimit } from './settings';
import { readPublishLog } from './store';

export interface QueuePreview {
  /** Files waiting in the queue (reserved files of a running batch are not counted). */
  waiting: number;
  nextStartAt?: string;
  waitReason?: Release['waitReason'];
  stop?: QueueStop;
  /** When the account's captcha pause ends on its own (ISO); only while one runs. */
  autoResumeAt?: string;
  /** The admin's pause of this account; only the admin lifts it. */
  adminPaused?: QueueState['adminPaused'];
  /** In start order; `startAt` only on the files of the next batch that cannot start now. */
  entries: { file: string; startAt?: string }[];
}

/**
 * What the limits would do with every account's queue right now, without starting anything: the same plan the release makes, over all accounts
 * (the shared budget needs them). A running batch or a failure pause of an account holds its waiting files.
 */
export function previewQueues(callerWorkspace?: string, now = new Date(), callerListed?: ListedAd[], onlyCaller = false): Map<string, QueuePreview> {
  const accounts = accountInputs(callerWorkspace, callerListed, onlyCaller);
  const settings = readPublishLimit();
  // Switched off: nothing waits, nothing is stopped or paused.
  if (!settings.enabled) return new Map(accounts.map((a) => [a.workspace, { waiting: 0, entries: [] }]));
  const releases = planRelease(accounts, settings, now, readPublishLog());
  const nowMs = now.getTime();
  const previews = new Map<string, QueuePreview>();
  for (const account of accounts) {
    const { queue } = account;
    const plan = releases.find((r) => r.workspace === account.workspace);
    const sorted = sortQueue(queue.entries);
    const pauseEnd = holdEnd(account.workspace);
    const running = queue.reserved.length > 0;
    // A stop or a quota hold decides the reason (like the runtime); only otherwise a failure pause shows its end.
    const stopped = plan?.waitReason !== undefined && plan.waitReason !== 'limit';
    const paused = !stopped && !running && pauseEnd > nowMs;
    // Files the plan releases start at once, unless the account is busy: then they wait for the batch or the pause.
    const releasedNow = running || paused ? new Set<string>() : new Set(plan?.files ?? []);
    const waitReason: Release['waitReason'] = paused ? 'failed' : releasedNow.size > 0 ? undefined : (plan?.waitReason ?? (running && sorted.length > 0 ? 'limit' : undefined));
    const nextStartAt = paused ? new Date(pauseEnd).toISOString() : plan?.nextStartAt;
    const nextBatchSize = Math.max(releasedNow.size, 1);
    let marked = 0;
    const entries = sorted.map((e) => {
      if (releasedNow.has(e.file) || !nextStartAt || marked >= nextBatchSize) return { file: e.file };
      marked++;
      return { file: e.file, startAt: nextStartAt };
    });
    const autoResumeAt = captchaResumeAt(queue, settings.scope === 'shared', settings.captchaResumeHours);
    previews.set(account.workspace, {
      waiting: queue.entries.length,
      ...(nextStartAt && sorted.length > 0 ? { nextStartAt } : {}),
      ...(waitReason && sorted.length > 0 ? { waitReason } : {}),
      // An account held by a shared captcha that another account hit shows the same captcha stop; its own „resume“ lifts it.
      ...(queue.stop ? { stop: queue.stop } : captchaHeld(queue, settings.scope === 'shared') && queue.captchaHold ? { stop: { reason: 'captcha' as const, since: queue.captchaHold.since } } : {}),
      ...(autoResumeAt ? { autoResumeAt } : {}),
      ...(queue.adminPaused ? { adminPaused: queue.adminPaused } : {}),
      entries,
    });
  }
  return previews;
}

/** One account's preview. Under a per-account limit only this account is planned. */
export function previewQueue(workspace: string, now = new Date(), listed?: ListedAd[]): QueuePreview {
  return previewQueues(workspace, now, listed, readPublishLimit().scope === 'account').get(workspace) ?? { waiting: 0, entries: [] };
}
