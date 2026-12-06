import cron from 'node-cron';
import { initMessaging } from '@/lib/messaging/gateway';
import { checkExpiringAds } from './expiry-check';
import { checkGuiUpdate } from './gui-update-check';
import { startMessagingWatch } from './messaging-watch';

const TIMEZONE = 'Europe/Berlin';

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
  cron.schedule('0 9 * * *', () => { checkExpiringAds().catch(() => {}); }, { timezone: TIMEZONE });
  cron.schedule('0 10 * * *', () => { checkGuiUpdate().catch(() => {}); }, { timezone: TIMEZONE });
}
