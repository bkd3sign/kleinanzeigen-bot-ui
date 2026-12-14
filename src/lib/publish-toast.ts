import { localClock } from '@/lib/format-date';
import { outcomeOf, type PublishOutcome, type PublishResponse, type QueueInfo } from '@/lib/ads/quota-publish';
import { adsCount, isHeldReason, waitingAds } from '@/lib/publish-queue-text';

export interface PublishToast {
  type: 'success' | 'info';
  message: string;
}

export interface PublishToastTexts {
  /** The success text when a job started (publish started). */
  started: string;
  /** The user backed out of a dialog. */
  cancelled?: string;
  /** The ad stays saved as a draft. */
  draft?: string;
}

/** What the user is told about ads that went into the queue while no job started. */
function queuedText(queue: QueueInfo): string {
  if (queue.wait_reason === 'quota') return `Kontingent voll – ${waitingAds(queue.queued)} auf freie Plätze`;
  if (isHeldReason(queue.wait_reason)) return `Warteschlange angehalten – ${adsCount(queue.queued)} eingereiht`;
  const clock = localClock(queue.next_start_at);
  return clock ? `Limit erreicht – geht um ${clock} raus` : `${adsCount(queue.queued)} eingereiht – startet nach dem laufenden Durchgang`;
}

/**
 * The toasts that report the end of a publish request, from the route's answer. Nothing is called cancelled or restarted
 * unless something actually was: a job that started says so (and how many wait behind it), ads that only queued say when or why they
 * wait, ads the queue refused or already held are reported on their own.
 */
export function publishToasts(outcome: PublishOutcome, texts: PublishToastTexts): PublishToast[] {
  if (outcome.status === 'cancelled') return [{ type: 'info', message: texts.cancelled ?? 'Veröffentlichung abgebrochen' }];
  if (outcome.status === 'draft') return [{ type: 'info', message: texts.draft ?? 'Als Entwurf gespeichert – nicht veröffentlicht' }];

  const queue = outcome.queue;
  const queued = queue?.queued ?? 0;
  const rejected = queue?.rejected?.length ?? 0;
  const toasts: PublishToast[] = [];

  if (outcome.status === 'started') {
    const clock = localClock(queue?.next_start_at);
    toasts.push({ type: 'success', message: queued > 0 ? `${texts.started}, ${waitingAds(queued)}${clock ? ` (nächster Start ${clock})` : ''}` : texts.started });
  } else if (outcome.status === 'queued' && queued > 0) {
    toasts.push({ type: 'info', message: queuedText(outcome.queue) });
  } else if (queue && (queue.already_queued ?? 0) > 0 && rejected === 0) {
    toasts.push({ type: 'info', message: 'Wartet bereits in der Warteschlange' });
  }

  if (rejected > 0) toasts.push({ type: 'info', message: `${adsCount(rejected)} unvollständig – nicht eingereiht` });
  if (toasts.length === 0) toasts.push({ type: 'info', message: 'Keine Anzeige eingereiht' });
  return toasts;
}

/** Two requests of one click (new ads and published ads) as one outcome, so the user gets one set of toasts. Declined runs are left out. */
export function mergeOutcomes(outcomes: PublishOutcome[]): PublishOutcome {
  const real = outcomes.filter((o): o is Extract<PublishOutcome, { status: 'started' | 'queued' }> => o.status === 'started' || o.status === 'queued');
  if (real.length === 0) return outcomes[0] ?? { status: 'cancelled' };
  if (real.length === 1) return real[0];
  const queues = real.flatMap((o) => (o.queue ? [o.queue] : []));
  const starts = queues.flatMap((q) => (q.next_start_at ? [q.next_start_at] : [])).sort();
  const reason = queues.find((q) => q.wait_reason)?.wait_reason;
  const queue: QueueInfo = {
    queued: queues.reduce((sum, q) => sum + (q.queued ?? 0), 0),
    rejected: queues.flatMap((q) => q.rejected ?? []),
    already_queued: queues.reduce((sum, q) => sum + (q.already_queued ?? 0), 0),
    ...(starts.length > 0 ? { next_start_at: starts[0] } : {}),
    ...(reason ? { wait_reason: reason } : {}),
  };
  const started = real.find((o) => o.status === 'started');
  return started ? { status: 'started', job: started.job, queue } : { status: 'queued', queue };
}

/** The toasts for the answer of repeat (a started job, or ads that went back into the queue). */
export function repeatToasts(response: PublishResponse, startedText: string): PublishToast[] {
  return publishToasts(outcomeOf(response), { started: startedText });
}
