import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import cryptoModule from 'crypto';
import type { Job } from '@/types/bot';
import { jobs, cleanupJobs, generateJobId } from '@/lib/bot/jobs';
import { fetchRelease, findReleaseAsset, botAssetName } from '@/lib/bot/release-asset';
import { writeInstalledChannel, type BotChannel } from '@/lib/bot/bot-channel';
import { describeExecFailure } from '@/lib/bot/process-done';
import { exitCodeHints } from '@/lib/bot/diagnostics';
import { isQueueBusy } from '@/lib/bot/queue';
import { getProfileHolderPids } from '@/lib/bot/browser-cleanup';
import { loginProfilePath } from '@/lib/bot/profile-path';
import { allWorkspaces } from '@/lib/push/workspaces';
import { ApiError } from '@/lib/security/validation';

/**
 * Start a tracked bot update job (Admin → Bot-Update, and after an app update); the returned promise settles with the job's
 * final state. `cleanProfile: false` keeps the bot's browser profile (and login) so the automatic update does not log the bot out.
 */
export function startBotUpdateJob(
  channel: BotChannel,
  owner: { userId: string; workspace: string },
  opts: { label?: string; cleanProfile?: boolean } = {},
): { job: Job; done: Promise<Job> } {
  const { label, cleanProfile = true } = opts;
  // The update replaces the binary a running job executes and shares one temp file: never two at once.
  if (isQueueBusy()) throw new ApiError(409, 'Ein Bot-Lauf ist aktiv – das Bot-Update danach starten.');
  for (const j of jobs.values()) {
    if (j.status === 'running' && parseBotUpdateCommand(j.command)) throw new ApiError(409, 'Ein Bot-Update läuft bereits.');
  }
  cleanupJobs();
  const job: Job = {
    job_id: generateJobId(),
    command: `update-bot (${channel})${label ? ` · ${label}` : ''}`,
    status: 'running',
    started_at: new Date().toISOString(),
    output: '',
    user_id: owner.userId,
    workspace: owner.workspace,
  };
  jobs.set(job.job_id, job);
  const done = runBotUpdate(job.job_id, channel, cleanProfile)
    .catch(() => { /* error handled in job status */ })
    .then(() => job);
  return { job, done };
}

/** Channel and label of an update job's command ("update-bot (preview) · …"), null for bot CLI commands. */
export function parseBotUpdateCommand(command: string): { channel: BotChannel; label?: string } | null {
  const m = /^update-bot \((latest|preview)\)(?: · (.+))?$/.exec(command);
  if (!m) return null;
  return m[2] ? { channel: m[1] as BotChannel, label: m[2] } : { channel: m[1] as BotChannel };
}

export const BOT_DIR = process.env.BOT_DIR || process.cwd();
export const BOT_CMD = process.env.BOT_CMD || path.join(BOT_DIR, 'bot', 'kleinanzeigen-bot');
// Release API + ~15 MB binary; a stalled connection must fail the job instead of hanging it.
const FETCH_TIMEOUT_MS = 300_000;
const execFileAsync = promisify(execFile);

/** Output of `<binary> version`, without blocking the event loop (a cold PyInstaller start is slow). */
async function botVersion(binary: string, timeoutMs: number): Promise<string> {
  const { stdout } = await execFileAsync(binary, ['version'], { timeout: timeoutMs });
  return stdout.toString().trim();
}

/**
 * Run the bot update as a tracked job with live output.
 */
async function runBotUpdate(jobId: string, channel: BotChannel, cleanProfile: boolean): Promise<void> {
  const job = jobs.get(jobId);
  if (!job) return;

  const log = (line: string) => {
    job.output += line + '\n';
  };

  try {
    const assetName = botAssetName();

    // Step 1: Current version
    let oldVersion = 'nicht installiert';
    try {
      oldVersion = await botVersion(BOT_CMD, 10_000);
    } catch {
      // Bot might not exist yet
    }
    log(`Aktuelle Version: ${oldVersion}`);
    log(`Channel: ${channel}`);
    log(`Plattform: ${assetName.replace('kleinanzeigen-bot-', '')}`);
    log('');

    // Step 2: Resolve the asset and its SHA256 digest via the release API
    log('Release-Daten abrufen…');
    const asset = findReleaseAsset(await fetchRelease(channel, FETCH_TIMEOUT_MS), assetName);
    log(`  Erwartete SHA256: ${asset.sha256.slice(0, 16)}…`);

    // Step 3: Download binary
    log('');
    log(`Binary herunterladen: ${assetName}`);
    const binaryResponse = await fetch(asset.url, {
      headers: { Accept: 'application/octet-stream' },
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!binaryResponse.ok) {
      throw new Error(`Download fehlgeschlagen: HTTP ${binaryResponse.status} ${binaryResponse.statusText}`);
    }
    const binaryBuffer = Buffer.from(await binaryResponse.arrayBuffer());
    log(`  Heruntergeladen: ${(binaryBuffer.length / 1024 / 1024).toFixed(1)} MB`);
    if (binaryBuffer.length !== asset.size) {
      throw new Error(`Unvollständiger Download: ${binaryBuffer.length} statt ${asset.size} Bytes`);
    }

    // Step 4: Checksum verification
    const actualHash = cryptoModule.createHash('sha256').update(binaryBuffer).digest('hex');
    if (actualHash !== asset.sha256) {
      throw new Error(`Prüfsumme ungültig! Erwartet ${asset.sha256}, erhalten ${actualHash}`);
    }
    log(`  SHA256: ${actualHash.slice(0, 16)}… OK`);

    // Step 5: Write and verify new binary
    log('');
    log('Neue Binary installieren…');

    const botPath = BOT_CMD;
    const tempPath = `${botPath}.update-tmp`;

    const botDir = path.dirname(botPath);
    if (!fs.existsSync(botDir)) {
      fs.mkdirSync(botDir, { recursive: true });
      log(`  Verzeichnis erstellt: ${botDir}`);
    }

    try {
      fs.writeFileSync(tempPath, binaryBuffer);
      fs.chmodSync(tempPath, 0o755);
    } catch (err) {
      fs.rmSync(tempPath, { force: true });
      throw err;
    }
    log(`  Temporäre Datei geschrieben: ${tempPath}`);

    // Verify the new binary works. The first run of a freshly written PyInstaller
    // binary is cold — it unpacks ~15 MB to a temp dir before responding, which can
    // take well over 10 s (especially on macOS), so allow a generous timeout here.
    log('  Neue Binary testen…');
    let newVersion: string;
    try {
      newVersion = await botVersion(tempPath, 120_000);
      log(`  Neue Version: ${newVersion} — OK`);
    } catch (err) {
      fs.unlinkSync(tempPath);
      const failure = describeExecFailure(err);
      log(`  FEHLER: Neue Binary startet nicht: ${failure.detail}`);
      log('  Update abgebrochen. Alte Version bleibt erhalten.');
      job.status = 'failed';
      job.exit_code = failure.exitCode;
      job.hints = exitCodeHints(failure.exitCode);
      job.finished_at = new Date().toISOString();
      return;
    }

    // Step 6: Atomic replace
    fs.renameSync(tempPath, botPath);
    log(`  Binary ersetzt: ${botPath}`);
    // Remembered so the About dialog can tell an update on this channel from a channel switch.
    try {
      await writeInstalledChannel(BOT_DIR, channel);
    } catch (err) {
      console.warn(`[bot-update] Installed channel not saved: ${err instanceof Error ? err.message : String(err)}`);
    }

    // Step 6b: Clean browser profiles — a new bot version may need a fresh profile (manual update only).
    // Every workspace has its own profile; one a live browser (VNC login, messaging) still holds stays.
    if (cleanProfile) {
      for (const ws of allWorkspaces()) {
        const holders = await getProfileHolderPids(ws);
        const label = path.relative(BOT_DIR, ws) || 'Hauptprofil';
        if (holders === null || holders.length > 0) {
          log(`  Browser-Profil (${label}) bleibt erhalten: Browser läuft noch`);
          continue;
        }
        try {
          fs.rmSync(loginProfilePath(ws), { recursive: true, force: true });
          log(`  Browser-Profil (${label}) bereinigt (wird beim nächsten Start neu erstellt)`);
        } catch { /* fine */ }
      }
    } else {
      log('  Browser-Profil bleibt erhalten (Anmeldung bleibt bestehen)');
    }

    // Step 7: Final verification
    log('');
    let verifiedVersion: string;
    try {
      verifiedVersion = await botVersion(botPath, 10_000);
    } catch {
      verifiedVersion = newVersion;
    }

    log('############################################');
    log(`Bot aktualisiert: ${oldVersion} → ${verifiedVersion}`);
    log('############################################');

    job.status = 'completed';
    job.exit_code = 0;
    job.finished_at = new Date().toISOString();
  } catch (err) {
    log('');
    log(`FEHLER: ${err instanceof Error ? err.message : String(err)}`);
    job.status = 'failed';
    job.exit_code = 1;
    job.finished_at = new Date().toISOString();
  }
}
