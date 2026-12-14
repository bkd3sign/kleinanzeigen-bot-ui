// The one status bar under the navigation: which publish message it shows (at most one), its texts, buttons and how it can be hidden.

import { quotaBarCopy, type BarStage } from '@/lib/ads/quota-bar';
import type { QuotaBucketView } from '@/lib/ads/quota-view';
import { localClock } from '@/lib/format-date';
import { isHeldReason, isHoldStop, stopTitle, waitingAds } from '@/lib/publish-queue-text';
import type { PublishQueueState } from '@/types/publish-queue';
import type { QueueStop } from '@/types/publish-throttle';

export type BannerKind = 'admin-pause' | 'stop' | 'quota-stop' | 'quota-unknown' | 'quota' | 'waiting';
export type BannerAction = 'resume' | 'admin-resume' | 'check' | 'clear' | 'ignore';
export interface PublishBanner {
  kind: BannerKind;
  tone: 'info' | 'warning' | 'danger';
  /** Bold lead and rest of the text (same on every viewport). */
  strong: string;
  rest: string;
  /** Buttons in display order; „Ausblenden“ follows when `dismissKey` is set. */
  actions: BannerAction[];
  /** The hide slot („Ausblenden“ offered, 24 hours per slot); null = cannot be hidden. */
  dismissKey: BarStage | null;
}
/** Which stop holds the queue: the account's own non-quota stop, else the plan's held reason (e.g. another account's captcha), else a quota stop. */
function stopOf(queue: PublishQueueState): QueueStop | undefined {
  if (queue.stop && queue.stop.reason !== 'quota') return queue.stop;
  const held: QueueStop | undefined = isHeldReason(queue.wait_reason) ? { reason: queue.wait_reason, since: '' } : undefined;
  return held ?? queue.stop;
}

/**
 * The message of the bar, by priority: admin pause, a captcha / cancel / failure stop, the queue's quota stop (known numbers, red, whatever
 * the browser's own count says), a quota stop on unknown numbers, the red full quota, then the blue 90 % warning. Ads that wait outrank the
 * blue warning (its numbers ride along) but not the red full quota. Only the blue warning and the red stop without a queue stop can be hidden;
 * a hidden one gives way to the next message.
 */
export function publishBanner(
  bucket: QuotaBucketView | null,
  queue: PublishQueueState | undefined,
  isAdmin: boolean,
  /** Quota stages the user has hidden right now. */
  hidden: Partial<Record<BarStage, boolean>> = {},
): PublishBanner | null {
  const waiting = queue?.waiting ?? 0;
  const clear: BannerAction[] = waiting > 0 ? ['clear'] : [];

  if (queue?.admin_paused) {
    // An admin sees it as their own pause and can lift it for their account here; everyone else waits for the admin.
    const own = isAdmin;
    const starts = waiting === 1 ? '1 Anzeige wartet und startet' : `${waiting} Anzeigen warten und starten`;
    return {
      kind: 'admin-pause',
      tone: 'warning',
      strong: own ? 'Veröffentlichen angehalten:' : 'Vom Admin angehalten:',
      rest: own
        ? ` Du hast alle Konten pausiert.${waiting > 0 ? ` ${waitingAds(waiting)}.` : ''}`
        : ` Ein Admin hat das Veröffentlichen pausiert. ${waiting > 0 ? `${starts}, sobald er fortsetzt.` : 'Neue Anzeigen warten, bis er fortsetzt.'}`,
      actions: [...(own ? ['admin-resume' as const] : []), ...clear],
      dismissKey: null,
    };
  }

  const stop = queue ? stopOf(queue) : undefined;
  if (queue && stop && isHoldStop(stop)) {
    const clock = localClock(queue.next_start_at);
    return {
      kind: 'stop',
      tone: 'warning',
      strong: stopTitle(stop, queue.auto_resume_at),
      rest: `${clock ? ` · nächster Start ${clock}` : ''}${waiting > 0 ? ` · ${waitingAds(waiting)}` : ''}`,
      actions: ['resume', ...clear],
      dismissKey: null,
    };
  }

  if (queue && queue.enabled && stop?.reason === 'quota' && queue.quota?.free != null) {
    const copy = quotaBarCopy(bucket, true, queue);
    if (copy) return { ...copy, kind: 'quota-stop', actions: ['check', ...clear], dismissKey: null };
  }

  if (queue && stop?.reason === 'quota' && queue.quota?.free == null) {
    return {
      kind: 'quota-unknown',
      tone: 'info',
      strong: 'Kontingent unbekannt – Anzeigen laufen weiter',
      rest: waiting > 0 ? ` · ${waitingAds(waiting)}` : '',
      actions: ['check', ...clear],
      dismissKey: null,
    };
  }

  const quota = quotaBarCopy(bucket, queue?.enabled === true);
  const dismissKey: BarStage | null = quota?.dismissible ? (quota.tone === 'danger' ? 'stop' : 'warn') : null;
  const hiddenQuota = dismissKey !== null && hidden[dismissKey] === true;
  // Ads that wait outrank the blue warning (the warning's numbers ride along); a hidden quota message gives way to whatever comes next.
  const info = quota && !hiddenQuota && quota.tone === 'info' && bucket && bucket.limit !== null ? { used: bucket.used, limit: bucket.limit } : null;
  if (quota && !hiddenQuota && (!info || waiting === 0)) {
    return { ...quota, kind: 'quota', actions: [], dismissKey };
  }

  if (queue && waiting > 0) {
    const clock = localClock(queue.next_start_at);
    return {
      kind: 'waiting',
      tone: 'info',
      strong: waitingAds(waiting),
      rest: `${clock ? ` · nächster Start ${clock}` : ''}${info ? ` · Kontingent ${info.used} von ${info.limit}` : ''}`,
      actions: ['clear', ...(isAdmin ? ['ignore' as const] : [])],
      dismissKey: null,
    };
  }
  return null;
}
