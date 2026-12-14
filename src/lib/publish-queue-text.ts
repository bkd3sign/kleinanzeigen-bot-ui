import { formatDayMonthLongTime, localClock } from '@/lib/format-date';
import type { QueueStop } from '@/types/publish-throttle';
import type { PublishQueueState, QueueWaitReason } from '@/types/publish-queue';

/** The reasons that hold a queue until the user (or another account's captcha) lifts it; they outrank a quota stop and a plain limit wait. */
export const HELD_REASONS = ['captcha', 'cancelled', 'failed'] as const;

export const isHeldReason = (reason: QueueWaitReason | undefined): reason is (typeof HELD_REASONS)[number] =>
  reason !== undefined && (HELD_REASONS as readonly string[]).includes(reason);

/** The ad count with a waiting verb, singular or plural. */
export const waitingAds = (n: number): string => `${n} ${n === 1 ? 'Anzeige wartet' : 'Anzeigen warten'}`;

/** The ad count with the ad noun, singular or plural. */
export const adsCount = (n: number): string => `${n} ${n === 1 ? 'Anzeige' : 'Anzeigen'}`;

/** Toast after saving the settings; saving a looser limit can start waiting ads at once. */
export const settingsSavedText = (started: number | undefined): string =>
  started ? `Einstellungen gespeichert – ${started} wartende ${started === 1 ? 'Anzeige startet' : 'Anzeigen starten'} jetzt` : 'Einstellungen gespeichert';

/** Label of a stop for the admin overview; a failed stop says what it waits for. */
export function stopLabel(reason: QueueStop['reason'], detail?: QueueStop['detail']): string {
  if (reason === 'failed' && detail === 'login') return 'Anmeldung nötig';
  if (reason === 'failed' && detail === 'payment') return 'Zahlung nötig';
  if (reason === 'failed' && detail === 'failures') return 'Läufe ohne Erfolg';
  return STOP_LABEL[reason];
}

/** A stop that holds the queue until someone lifts it or its pause ends; a quota stop is shown by its own message. */
export type HoldStop = QueueStop & { reason: Exclude<QueueStop['reason'], 'quota'> };

export const isHoldStop = (stop: QueueStop): stop is HoldStop => stop.reason !== 'quota';

/** Title of the bar for a stopped queue; `autoResumeAt` (ISO) names the end of a running captcha pause. */
export function stopTitle(stop: HoldStop, autoResumeAt?: string): string {
  switch (stop.reason) {
    case 'captcha': {
      const clock = localClock(autoResumeAt);
      return clock ? `Captcha erkannt – geht um ${clock} automatisch weiter` : 'Captcha erkannt – Warteschlange angehalten';
    }
    case 'cancelled':
      return 'Warteschlange angehalten';
    case 'failed':
      if (stop.detail === 'login') return 'Veröffentlichen angehalten – der Bot braucht dich (Anmeldung)';
      if (stop.detail === 'payment') return 'Veröffentlichen angehalten – Kleinanzeigen verlangt eine Zahlung';
      if (stop.detail === 'failures') return 'Veröffentlichen angehalten – 3 Läufe in Folge ohne Erfolg';
      return 'Veröffentlichen angehalten';
  }
}

/** Short label of a stop for the admin overview. */
const STOP_LABEL: Record<QueueStop['reason'], string> = {
  captcha: 'Captcha',
  quota: 'Kontingent voll',
  cancelled: 'Angehalten',
  failed: 'Bot braucht dich',
};

/** The next-start part of a text, empty when no start time is known. */
export const nextStartText = (iso: string | undefined): string => {
  const clock = localClock(iso);
  return clock ? `nächster Start ${clock}` : '';
};

/** The share a quota stop resumes at as { threshold, limit }; null threshold means „as soon as a place is free“. */
function quotaResume(queue: PublishQueueState): { threshold: number | null; limit: number | null } {
  const limit = queue.stop?.limit ?? queue.quota?.limit ?? null;
  const percent = queue.quota?.resume_at_percent ?? 100;
  return { threshold: percent === 100 || limit === null ? null : Math.floor((limit * percent) / 100), limit };
}

/** What a quota stop waits for: the used share it resumes at, and when the numbers were read. */
export function quotaStopBody(queue: PublishQueueState): string {
  const { threshold, limit } = quotaResume(queue);
  const resume = threshold === null ? 'Geht weiter, sobald ein Platz frei ist' : `Geht weiter ab ${threshold} von ${limit}`;
  const checked = queue.quota?.checked_at ? ` · geprüft am ${formatDayMonthLongTime(queue.quota.checked_at)}` : '';
  return `${resume}${checked}`;
}

