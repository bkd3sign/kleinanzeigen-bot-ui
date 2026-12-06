import fs from 'fs';
import path from 'path';
import { readInstalledChannel, sha256File, type BotChannel } from '@/lib/bot/bot-channel';
import { fetchRelease, findReleaseAsset, botAssetName } from '@/lib/bot/release-asset';
import { startBotUpdateJob } from '@/lib/bot/bot-update';
import { isQueueBusy } from '@/lib/bot/queue';
import { sleep } from '@/lib/browser/cdp';

// App version that last brought the bot up to date; a different running version means an app update.
const APP_VERSION_FILE = path.join('.temp', 'app-version.json');
const RELEASE_LOOKUP_TIMEOUT_MS = 30_000;

export type AutoUpdateResult = 'disabled' | 'custom-bot' | 'unchanged' | 'current' | 'updated' | 'failed' | 'offline';

/** Stable, unless the user consciously installed preview in the app (only that writes 'preview'). */
export function autoUpdateChannel(botDir: string): BotChannel {
  return readInstalledChannel(botDir) === 'preview' ? 'preview' : 'latest';
}

function readRecordedVersion(botDir: string): string | null {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(botDir, APP_VERSION_FILE), 'utf-8')) as { version?: unknown };
    return typeof data.version === 'string' ? data.version : null;
  } catch {
    return null;
  }
}

function recordVersion(botDir: string, version: string): void {
  const file = path.join(botDir, APP_VERSION_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version }), 'utf-8');
}

/**
 * After an app update (running version differs from the recorded one), bring the bot to the newest build of its channel through the regular
 * update job; waits for a running bot job. Offline or a failed update leaves the version unrecorded, so the next start retries. BOT_AUTO_SYNC=false
 * opts out. Only the bundled bot is managed: a custom BOT_CMD is never replaced without a click in "Über".
 */
export async function updateBotAfterAppUpdate(opts: {
  botDir: string;
  botCmd: string;
  appVersion: string | undefined;
  idlePollMs?: number;
}): Promise<AutoUpdateResult> {
  if (process.env.BOT_AUTO_SYNC === 'false') return 'disabled';
  if (path.resolve(opts.botCmd) !== path.resolve(opts.botDir, 'bot', 'kleinanzeigen-bot')) return 'custom-bot';
  if (!opts.appVersion || readRecordedVersion(opts.botDir) === opts.appVersion) return 'unchanged';

  const channel = autoUpdateChannel(opts.botDir);
  let releaseSha: string;
  try {
    releaseSha = findReleaseAsset(await fetchRelease(channel, RELEASE_LOOKUP_TIMEOUT_MS), botAssetName()).sha256;
  } catch {
    return 'offline';
  }

  if (await sha256File(opts.botCmd) === releaseSha) {
    recordVersion(opts.botDir, opts.appVersion);
    return 'current';
  }

  // The binary swap waits for a running bot job; the profile (and its login) is kept.
  while (isQueueBusy()) await sleep(opts.idlePollMs ?? 30_000);
  const job = await startBotUpdateJob(
    channel,
    { userId: 'system', workspace: opts.botDir },
    { label: 'automatisch nach App-Update', cleanProfile: false },
  ).done;
  if (job.status !== 'completed') return 'failed';
  recordVersion(opts.botDir, opts.appVersion);
  return 'updated';
}
