import cron from 'node-cron';
import { initMessaging } from '@/lib/messaging/gateway';
import { checkExpiringAds } from './expiry-check';
import { checkGuiUpdate } from './gui-update-check';
import { startMessagingWatch } from './messaging-watch';
import { flushDeferredPushes, type StillHolds } from './deferred';
import { readQueue } from '@/lib/publish-throttle/store';
import { APP_TIMEZONE } from '@/lib/time-zone';
import { quotaUsageOf, reachesShare } from './quota-warning';

/** A deferred stop is only worth sending while it still holds: the quota stop of the account's queue, the share reached by the last sync. */
export const stopStillHolds: StillHolds = (check) => {
  if (check.kind === 'quota-stop') return readQueue(check.workspace).stop?.reason === 'quota';
  const usage = quotaUsageOf(check.workspace);
  return usage !== null && reachesShare(usage, check.threshold);
};

const g = globalThis as unknown as { __pushTriggersStarted?: boolean };

/**
 * Boot-time starters of the push triggers, once per process (the hook can run again on HMR reloads in dev):
 * messaging (the same init the first `/api/auth/me` does, so unread and `messaging_lost` pushes work after a
 * restart without the GUI), the unread watch and the two daily checks.
 */
export function startPushTriggers(): void {
  if (g.__pushTriggersStarted) return;
  g.__pushTriggersStarted = true;
  initMessaging();
  startMessagingWatch();
  cron.schedule('0 9 * * *', () => { checkExpiringAds().catch(() => {}); }, { timezone: APP_TIMEZONE });
  cron.schedule('0 10 * * *', () => { checkGuiUpdate().catch(() => {}); }, { timezone: APP_TIMEZONE });
  // Pushes held back by a quiet window go out once it is over (the entries are persisted, so a restart keeps them).
  cron.schedule('* * * * *', () => { flushDeferredPushes(stopStillHolds).catch(() => {}); }, { timezone: APP_TIMEZONE });
}
