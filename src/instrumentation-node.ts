/**
 * Node.js part of the instrumentation hook, loaded only in the Node runtime (see instrumentation.ts).
 * Crash guards: an unhandled rejection or uncaught exception is logged instead of taking the server down.
 */
import { updateBotAfterAppUpdate } from '@/lib/bot/auto-update';
import { BOT_DIR, BOT_CMD } from '@/lib/bot/bot-update';
import { reasonOf } from '@/lib/log/reason';

const g = globalThis as unknown as { __crashGuardsRegistered?: boolean };

/**
 * Moves legacy files into `.data/` before anything reads or writes them; a failure only logs, the legacy files stay in use.
 * Also checks once whether directory locks work on the data folder's filesystem (shown under "Über" when not).
 */
async function migrateStorage(): Promise<void> {
  try {
    const { migrateAll, removeLeftoverTmpEverywhere } = await import('@/lib/store/migrate');
    const { allWorkspaces } = await import('@/lib/push/workspaces');
    const { lockReliable } = await import('@/lib/store/lock');
    const { botDir } = await import('@/lib/store/file');
    if (!lockReliable(botDir())) {
      console.warn('[Kompatibilität] Dateisperren auf dem Datenordner unzuverlässig, gleichzeitige Zugriffe können sich überschreiben');
    }
    removeLeftoverTmpEverywhere(allWorkspaces());
    await migrateAll();
  } catch (err) {
    console.warn('[Kompatibilität] Datenübernahme nicht ausgeführt:', reasonOf(err));
  }
}

export async function registerNode(): Promise<void> {
  // Register once — the hook can run again on HMR reloads in dev.
  if (g.__crashGuardsRegistered) return;
  g.__crashGuardsRegistered = true;
  process.on('unhandledRejection', (reason) => {
    console.error('[unhandledRejection] kept server alive — please fix the source:', reason);
  });

  // An uncaught exception may leave state inconsistent. We keep the server running (availability
  // over strictness for a self-hosted deployment) but log it prominently so the bug gets fixed.
  process.on('uncaughtException', (err) => {
    console.error('[uncaughtException] kept server alive — please fix the source:', err);
  });

  // The scheduler, push triggers and cleanup read the datasets, so the hand-over runs first.
  await migrateStorage();

  // Push triggers (unread watch, expiry and update checks) run in every environment: dev test apps need them too.
  // Dynamic import: the Node-only bot/messaging graph stays out of the module's static imports.
  import('@/lib/push/triggers')
    .then(({ startPushTriggers }) => startPushTriggers())
    .catch((err) => console.warn('[push] triggers not started:', reasonOf(err)));

  // Cron schedules register at boot: nightly publish/update runs must fire after a restart without anyone opening the GUI.
  import('@/lib/bot/scheduler')
    .then(({ initScheduler }) => initScheduler())
    .catch((err) => console.warn('[scheduler] not started:', reasonOf(err)));

  // Daily housekeeping at 03:30 (incomplete offline drafts, unused thumbnails, stale push state).
  import('@/lib/maintenance/cleanup')
    .then(({ startDailyCleanup }) => startDailyCleanup())
    .catch((err) => console.warn('[cleanup] not scheduled:', reasonOf(err)));

  // After an app update, bring the bot to the newest build of its channel (stable unless the user
  // chose preview). Runs in the background; failures only log, the next start retries. Production
  // only: dev servers (local tests) run a fake BOT_CMD that must never be replaced by a real bot.
  if (process.env.NODE_ENV !== 'production') return;
  updateBotAfterAppUpdate({ botDir: BOT_DIR, botCmd: BOT_CMD, appVersion: process.env.NEXT_PUBLIC_APP_VERSION })
    .then((result) => {
      if (result === 'offline' || result === 'failed') {
        console.warn(`[bot-auto-update] ${result} — the bot stays as it is; retrying at the next start`);
      }
    })
    .catch((err) => console.warn('[bot-auto-update] skipped:', err));
}
