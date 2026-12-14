import { spawn } from 'child_process';
import type { Writable } from 'stream';
import path from 'path';
import yaml from 'js-yaml';
import { jobs, jobPids } from '@/lib/bot/jobs';
import { readMergedConfig } from '@/lib/yaml/config';
import { resolveBrowserMode, buildBrowserConfig, visibleRunTarget, BROWSER_COMMANDS, type BrowserMode } from '@/lib/bot/browser-mode';
import { diagnoseJobOutput, PAYMENT_FORM_LINE, PAYMENT_STOP_LINE } from '@/lib/bot/diagnostics';
import { adIssuesWanted, extractAdIssues } from '@/lib/bot/ad-issues';
import { extractCDPPort, injectExtensionScripts } from '@/lib/bot/cdp-scripts';
import { hookCookiesAfterLogin } from '@/lib/stats/cookie-hook';
import { kaSyncMessage } from '@/lib/stats/stats-fetcher';
import { syncKaState } from '@/lib/stats/sync-flight';
import { formatLogTimestamp as formatTs } from '@/lib/bot/log-time';
import { syncOnlineIdsFromApi } from '@/lib/bot/hooks';
import { detectLoginOutcome } from '@/lib/bot/login-detection';
import { PER_AD_COMMANDS, RUNNER_TIMESTAMP, perAdOutcomes } from '@/lib/bot/batch-result';
import { loginProfilePath } from '@/lib/bot/profile-path';
import { requestSmsCodeOnPort } from '@/lib/browser/login';
import { startVncDisplay, stopVncKiosk, stopVncLogin, getVncSession, ensureDesktopGeometry } from '@/lib/vnc/lifecycle';
import { acquireBrowserLock, releaseBrowserLock } from '@/lib/bot/browser-lock';
import { normalizeExitCode, onProcessDone } from '@/lib/bot/process-done';
import { scopeAdFilesForCommand } from '@/lib/bot/ad-files-scope';
import { adFilesPatterns, adFilesMismatch } from '@/lib/bot/partial-publish';
import { writePrivateFileSync } from '@/lib/security/private-file';
import { notifyJobStatus } from '@/lib/push/messages';
import { reasonOf } from '@/lib/log/reason';
import type { JobStatus } from '@/types/bot';
import { RESUMED_LINE } from '@/lib/bot/last-attempt';

export const BOT_DIR = process.env.BOT_DIR || process.cwd();

/** Rewrite merged.browser for an invisible (--headless) or visible (own window) bot browser. */
export function applyBrowserMode(merged: Record<string, unknown>, workspace: string, visible: boolean): void {
  const browser = (merged.browser ?? {}) as Record<string, unknown>;
  const baseArguments = Array.isArray(browser.arguments) ? (browser.arguments as string[]) : [];
  const built = buildBrowserConfig({ visible, profilePath: loginProfilePath(workspace), baseArguments });
  merged.browser = { ...browser, ...built };
}

const BOT_CMD = process.env.BOT_CMD || path.join(BOT_DIR, 'bot', 'kleinanzeigen-bot');
const MAX_JOB_OUTPUT_SIZE = 5 * 1024 * 1024; // 5 MB max output per job
const BOT_EXIT_GRACE_MS = 3000; // after 'exit': let stdio drain before finishing without 'close'
// Matches ANSI SGR color/style escape sequences (\x1b[..m) emitted when the bot runs in a PTY.
const ANSI_ESCAPE = /\x1b\[[0-9;]*m/g;
const RUNNER_TS_START = new RegExp(`^${RUNNER_TIMESTAMP}`);

// Commands that run on exactly the ad files stored with the job (their ids do not exist yet): the per-run bot config lists only those files
// and the bot's matched-file count is checked against them.
const FILE_SCOPED_COMMANDS: ReadonlySet<string> = new Set(['publish', 'draft']);

// Store stdin references for running jobs (for MFA code injection)
const globalStdins = globalThis as unknown as { __jobStdins?: Map<string, Writable> };
if (!globalStdins.__jobStdins) globalStdins.__jobStdins = new Map();
export const jobStdins: Map<string, Writable> = globalStdins.__jobStdins;

/**
 * Resume a job paused at a login/CAPTCHA wall (waiting_for_user): the bot is blocked on
 * stdin (ainput) inside its PTY. Write a newline to release it, then clear the wait state
 * so it counts as running again. Returns false if the job has no live stdin.
 */
export function resumePausedJob(jobId: string): boolean {
  const stdin = jobStdins.get(jobId);
  if (!stdin) return false;
  // While paused, the login window (resize=remote) may have shrunk the VNC screen below 768 px —
  // the bot would continue in KA's mobile layout. ensureDesktopGeometry runs synchronously.
  const job = jobs.get(jobId);
  const vncDisplay = job ? getVncSession(job.workspace)?.display : undefined;
  if (vncDisplay !== undefined) void ensureDesktopGeometry(vncDisplay);
  try {
    stdin.write('\n');
  } catch {
    return false;
  }
  if (job && job.status === 'waiting_for_user') {
    job.waiting_for_user = false;
    job.pause_reason = undefined;
    job.status = 'running';
    job.last_output_at = new Date().toISOString();
    job.output += `\n${RESUMED_LINE}\n`;
  }
  return true;
}

/**
 * Determine job status from bot output and exit code.
 * Exported for unit testing.
 */
export function detectJobStatus(
  output: string,
  exitCode: number,
  command = '',
): 'completed' | 'completed_with_errors' | 'failed' {
  // Per-ad commands report each ad on its own line, on any log level (failures are on [FEHLER] lines the summary rule below never sees).
  if (PER_AD_COMMANDS.has(command)) {
    const { succeeded, failed } = perAdOutcomes(output, command === 'sync-status');
    if (failed > 0) return succeeded > 0 ? 'completed_with_errors' : 'failed';
    // Outcome lines without a failure decide on their own; the summary rule below would misread words inside ad titles.
    if (succeeded > 0 && exitCode === 0) return 'completed';
  }
  const resultLines = output.split('\n')
    .map(l => l.replace(RUNNER_TS_START, ''))
    .filter(l => /^\[(INFO|WARNUNG)\]/.test(l.trimStart()))
    .join('\n');
  const hasSuccesses = /ERFOLG|erfolgreich|successfully/i.test(resultLines);
  const hasFailures = /\bfehlgeschlagen\b|\bfailed\b|\bFEHLER\b|\bTimeoutError\b/i.test(resultLines) &&
    !/0 fehlgeschlagen|0 failed|keine\b.*\bfehler/i.test(resultLines);

  if (exitCode === 0 && !hasFailures) return 'completed';
  if (hasSuccesses && hasFailures) return 'completed_with_errors';
  if (exitCode === 0) return hasFailures ? 'completed_with_errors' : 'completed';
  return 'failed';
}

/**
 * True when bot output shows Chromium failed to start or connect (fatal: the run never reached its work). The error is logged on [FEHLER] lines,
 * which detectJobStatus's INFO/WARNUNG filter ignores, so it is detected separately; the queue auto-retries this class (transient profile lock).
 */
export function hasBrowserConnectionError(output: string): boolean {
  return /Failed to connect to browser|ConnectionRefusedError|Fehler beim Starten des Browsers/i.test(output);
}

/**
 * True when bot output shows it has PAUSED for the user (login/CAPTCHA wall or manual package selection) and is now blocking
 * on stdin (ainput). The bot runs with --lang=de, so ainput prompts are German; only the "...paused for manual inspection"
 * banners stay English. Matches both languages and every pause path so the UI flips to waiting_for_user instead of "running".
 */
export function isLoginPausePrompt(text: string): boolean {
  const t = text.toLowerCase();
  return (
    // English literal banners (language-independent — logged regardless of --lang)
    t.includes('paused for manual inspection') ||
    t.includes('security challenge is visible') ||
    // English ainput prompts (fallback when --lang is not de)
    t.includes('press enter when done') ||
    t.includes('press a key to continue') ||
    t.includes('press a key after solving') ||
    t.includes('then press enter to continue') ||  // manual package selection
    // German ainput prompts — the actual output under --lang=de
    t.includes('eingabetaste drücken') ||        // "EINGABETASTE drücken, wenn erledigt..."
    t.includes('eine taste drücken') ||          // "Eine Taste drücken, um fortzufahren / nachdem die Herausforderung..."
    t.includes('sicherheitsabfrage sichtbar') ||  // "# Falls eine Sicherheitsabfrage sichtbar ist, bitte lösen."
    t.includes('anschließend enter drücken')      // "Ein Paket auswählen und … veröffentlichen, anschließend Enter drücken..."
  );
}

/**
 * Final job status: login_required wins over generic failed.
 * Checks login outcome first; delegates to detectJobStatus otherwise.
 */
export function finalJobStatus(output: string, exitCode: number, command = ''): JobStatus {
  // A browser that never started/connected did no work: always a failure, even with exit 0 and the cause only on [FEHLER] lines.
  // Checked first, as a dead browser has no login outcome.
  if (hasBrowserConnectionError(output)) return 'failed';
  if (detectLoginOutcome(output) === 'login_failed') return 'login_required';
  return detectJobStatus(output, exitCode, command);
}

/**
 * Run a bot CLI command as a child process, streaming output line by line.
 * In multi-user mode, writes a merged config (server + user) before running.
 * Output is capped at MAX_JOB_OUTPUT_SIZE to prevent memory exhaustion.
 */
export async function runBotCommand(
  command: string,
  jobId: string,
  workspace: string,
): Promise<void> {
  // create-config writes a fresh config pointed at .bot-config.yaml to protect root. All other runs (single- AND multi-user) use a config derived
  // from readMergedConfig, so browser.mode (headless/visible) and the VNC profile lock apply everywhere; config.yaml hand-edits stay effective.
  const baseCmd = command.split(/\s+/)[0];
  let configPath: string;
  let tookBotLock = false;
  // Tracked across the run so the close handler can suppress the login-recovery
  // status in strict headless mode (no VNC fallback there).
  let browserMode: BrowserMode = 'auto';
  // True when the bot opens its own visible browser on the VNC display: it is spawned in a PTY
  // so stdin.isatty() is true and pause_on_login_detection_failure can take effect — the bot
  // then waits at a login/CAPTCHA wall for the user (watching via noVNC) instead of aborting.
  let vncRun = false;
  // True for any visible run (desktop window or VNC display), used for diagnostics.
  let visibleRun = false;
  // X display of that run (DISPLAY for the bot's browser).
  let vncDisplay: number | undefined;
  // AUTO-mode retry or learned preference: force this run visible so the user can sign in live,
  // even though the configured mode (auto) would normally be headless.
  const forceVisible = jobs.get(jobId)?.force_visible ?? false;
  // If setup throws AFTER the bot lock was acquired (e.g. a failed config write), release it here before rethrowing: the release otherwise
  // only runs in the proc close/error handlers, and a leaked 'bot' lock blocks bot runs AND VNC login for this workspace.
  try {
    if (baseCmd === 'create-config') {
      configPath = path.join(workspace, '.bot-config.yaml');
    } else {
      const merged = readMergedConfig(workspace);
      browserMode = resolveBrowserMode(merged);
      const isBrowserCmd = BROWSER_COMMANDS.has(baseCmd);
      const target = isBrowserCmd ? visibleRunTarget(browserMode, forceVisible) : 'headless';
      if (isBrowserCmd) {
        // The bot always launches its own browser on the shared profile. If the kiosk (login)
        // browser holds it, stop that first: only the kiosk for a run on the VNC display (the
        // display and viewer stay up), the whole VNC session otherwise.
        if (!acquireBrowserLock(workspace, 'bot')) {
          await (target === 'display' ? stopVncKiosk(workspace) : stopVncLogin(workspace));
          acquireBrowserLock(workspace, 'bot');
        }
        tookBotLock = true;
        if (target === 'display') {
          const session = await startVncDisplay(workspace);
          // A shrunken framebuffer (login modal resize=remote) would give the bot KA's mobile
          // layout — restore desktop width before its browser opens.
          await ensureDesktopGeometry(session.display);
          vncDisplay = session.display;
        }
      }
      applyBrowserMode(merged, workspace, target !== 'headless');
      // Visible run on the VNC display: let it pause at a login wall (instead of aborting) so
      // the user can sign in / solve the CAPTCHA in the noVNC view.
      vncRun = target === 'display';
      visibleRun = target !== 'headless';
      if (vncRun) {
        // The pause toggle lives under diagnostics.* in the bot's config model and is only accepted together with
        // diagnostics.capture_on.login_detection, so both are set (merged into any existing diagnostics block).
        const diag = (merged.diagnostics ?? {}) as Record<string, unknown>;
        const captureOn = (diag.capture_on ?? {}) as Record<string, unknown>;
        merged.diagnostics = {
          ...diag,
          capture_on: { ...captureOn, login_detection: true },
          pause_on_login_detection_failure: true,
        };
      }
      scopeAdFilesForCommand(merged, command, workspace);
      // File-scoped run (partial publish, draft): exactly the chosen files, for this run only (the file is rewritten for every run).
      const scopedFiles = jobs.get(jobId)?.files;
      if (FILE_SCOPED_COMMANDS.has(baseCmd) && scopedFiles?.length) merged.ad_files = adFilesPatterns(scopedFiles);
      configPath = path.join(workspace, '.bot-config.yaml');
      writePrivateFileSync(configPath, yaml.dump(merged, { flowLevel: -1, sortKeys: false }));
    }
  } catch (err) {
    if (tookBotLock) releaseBrowserLock(workspace, 'bot');
    throw err;
  }

  const logfileFlag = `--logfile=${path.join(BOT_DIR, 'kleinanzeigen-bot.log')}`;
  const langFlag = '--lang=de';
  const cmdArgs = command.split(/\s+/).filter(Boolean);
  const job = jobs.get(jobId);
  const lines: string[] = [];
  // Lines the queue wrote before this run (retry banners, cleanup/compatibility notes) stay on top
  // of the job log; status detection and hints read only this run's lines.
  const priorOutput = job?.output ?? '';
  if (job) job.run_output_start = priorOutput.length;
  const finalConfigFlag = `--config=${configPath}`;

  const botArgs = [...cmdArgs, finalConfigFlag, logfileFlag, langFlag];

  return new Promise<void>((resolve) => {
    // VNC run: spawn the bot inside a PTY (python pty.spawn) so stdin.isatty() is true and pause_on_login_detection_failure can wait for the user;
    // its browser opens on the VNC display. argv is passed directly; the wrapper maps the wait status to a shell-style exit code (signal → 128 + number).
    // Other runs: plain pipe spawn (no pause, fast SIGKILL).
    const proc = vncRun
      ? spawn('python3', ['-c', 'import os,pty,sys; s=pty.spawn(sys.argv[1:]); sys.exit(128+os.WTERMSIG(s) if os.WIFSIGNALED(s) else os.WEXITSTATUS(s))', BOT_CMD, ...botArgs], {
          cwd: workspace,
          stdio: ['pipe', 'pipe', 'pipe'],
          detached: true,
          env: { ...process.env, DISPLAY: `:${vncDisplay}` },
        })
      : spawn(BOT_CMD, botArgs, {
          cwd: workspace,
          stdio: ['pipe', 'pipe', 'pipe'],
          detached: true, // Create new process group so we can kill bot + chromium together
        });

    // Store PID for cancellation
    if (proc.pid) jobPids.set(jobId, proc.pid);
    if (proc.stdin) jobStdins.set(jobId, proc.stdin);

    if (!job) {
      resolve();
      return;
    }

    let totalSize = 0;
    let truncated = false;
    // Set once this run finished: late async writers (CDP hooks) must not touch the shared job log.
    let runEnded = false;
    // Set once the run reached Kleinanzeigen's order form (handled once per run).
    let atPaymentForm = false;
    // Partial line per stream between chunks: stdout (block-buffered JSON of `fields`) and stderr (log lines) must not glue together.
    const pending: Record<'out' | 'err', string> = { out: '', err: '' };

    function processData(stream: 'out' | 'err', data: Buffer): void {
      // Strip ANSI color codes (a VNC run's PTY makes the bot colorize its output; headless pipes are uncolored): the job log stays
      // readable and the pause/MFA string matching is not interrupted by color codes.
      const text = data.toString('utf-8').replace(ANSI_ESCAPE, '');

      if (!truncated) {
        // Split into complete lines; last entry is an incomplete line (no trailing \n yet)
        // A PTY (VNC run) ends lines with \r\n: drop the \r so line-based parsers see the same lines as from a pipe.
        const combined = pending[stream] + text;
        const parts = combined.split('\n').map((line) => line.replace(/\r$/, ''));
        pending[stream] = parts.pop() ?? '';

        // Prepend timestamp to each complete non-empty line; preserve blank lines as-is
        const stamped = parts.map(line => line ? `${formatTs()} ${line}` : '').join('\n')
          + (parts.length > 0 ? '\n' : '');

        totalSize += stamped.length;
        if (stamped) lines.push(stamped);

        if (totalSize > MAX_JOB_OUTPUT_SIZE) {
          truncated = true;
          lines.push('\n--- Output truncated (exceeded 5 MB limit) ---\n');
        }
      }

      // Detect Chrome CDP port and wire up post-login hooks (on raw text, before timestamp injection)
      const cdpPort = extractCDPPort(text);
      if (cdpPort && job) { job.cdp_port = cdpPort; }
      if (cdpPort) {
        const appendLine = (msg: string) => {
          if (runEnded || truncated) return;
          lines.push(`${formatTs()} ${msg}`);
          if (job) job.output = priorOutput + lines.join('');
        };
        injectExtensionScripts(cdpPort, appendLine).catch(() => { /* non-blocking */ });

        // Save session after login, fetch stats + sync online IDs (single API call) through the bot's own
        // browser (`browserPort`: Node is refused without one, and no second Chromium may use the profile).
        // Log lines after the run ended are dropped by appendLine (they would overwrite the job log).
        hookCookiesAfterLogin(cdpPort, workspace)
          .then(() => syncKaState(workspace, syncOnlineIdsFromApi, { browserPort: cdpPort }))
          .then((result) => {
            appendLine(kaSyncMessage(result));
          })
          .catch(() => { /* non-blocking */ });
      }

      // Order form: Kleinanzeigen wants money for this ad and the bot never pays. A VNC run pauses for the user (the prompt below flips it to
      // waiting_for_user, named as a payment); any other run would block on stdin until the watchdog, so it ends here (process group: bot + Chromium).
      if (job && !atPaymentForm && PAYMENT_FORM_LINE.test(text)) {
        atPaymentForm = true;
        if (vncRun) {
          job.pause_reason = 'payment';
        } else if (proc.pid) {
          lines.push(`${formatTs()} ${PAYMENT_STOP_LINE}\n`);
          const pid = proc.pid;
          try { process.kill(-pid, 'SIGTERM'); } catch { /* already gone */ }
          setTimeout(() => { try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ } }, 3000);
        }
      }

      // Detect a login/CAPTCHA pause: with pause_on_login_detection_failure + PTY the bot prints a prompt and blocks on stdin; surface it as
      // waiting_for_user so the UI asks the user to act in the VNC browser and the watchdog suspends. Resumed by writing to stdin (resume API).
      if (job && vncRun && !job.waiting_for_user && isLoginPausePrompt(text)) {
        job.waiting_for_user = true;
        job.status = 'waiting_for_user';
        try { notifyJobStatus(job, 'waiting_for_user'); } catch (err) { console.warn('[runner] push failed:', reasonOf(err)); }
      }

      // Detect MFA/verification challenges in bot output (SMS or email)
      if (job && !job.mfa_required) {
        if (
          text.includes('mfa-sms-challenge') ||
          text.includes('mfa-email-challenge') ||
          text.includes('email-verification') ||
          text.includes('Device verification message detected') ||
          text.includes('Geräteverifizierung erkannt')
        ) {
          job.mfa_required = true;
          try { notifyJobStatus(job, 'mfa_required'); } catch (err) { console.warn('[runner] push failed:', reasonOf(err)); }
          // The bot pauses at ainput() but never clicks "Code senden": request the SMS in its browser so the user gets a code. Best effort.
          if (job.cdp_port) requestSmsCodeOnPort(job.cdp_port).catch(() => { /* no browser tab / not that stage */ });
        }
      }

      // Flush to job on every chunk for live output
      if (job) {
        job.output = priorOutput + lines.join('');
        job.last_output_at = new Date().toISOString();
      }
    }

    const onStdout = (data: Buffer) => processData('out', data);
    const onStderr = (data: Buffer) => processData('err', data);
    proc.stdout?.on('data', onStdout);
    proc.stderr?.on('data', onStderr);

    // Finish on close, or 3s after exit when an inherited Chromium keeps the pipes open.
    onProcessDone(proc, (rawCode, signal) => {
      runEnded = true;
      const code = normalizeExitCode(rawCode, signal);
      // After an early finish (exit + grace) whatever holds the pipes may still write; detach so it
      // cannot overwrite lines the queue appends to job.output after resolve().
      proc.stdout?.off('data', onStdout);
      proc.stderr?.off('data', onStderr);
      // Flush any incomplete line that had no trailing newline
      for (const stream of ['out', 'err'] as const) {
        if (pending[stream] && !truncated) lines.push(`${formatTs()} ${pending[stream]}\n`);
        pending[stream] = '';
      }

      if (tookBotLock) releaseBrowserLock(workspace, 'bot');

      const pid = jobPids.get(jobId);
      jobPids.delete(jobId);
      jobStdins.delete(jobId);

      // A paused job (waiting_for_user) that reaches close ended without a resume — finalize
      // it like a running one so it never gets stuck in the wait state.
      if (job && (job.status === 'running' || job.status === 'waiting_for_user')) {
        job.waiting_for_user = false;
        job.pause_reason = undefined;
        // File-scoped run: the bot must have matched exactly the chosen files, else the run did something else.
        const mismatch = FILE_SCOPED_COMMANDS.has(baseCmd) ? adFilesMismatch(job.files, lines.join(''), baseCmd === 'draft' ? 'Entwurf' : undefined) : null;
        if (mismatch) lines.push(`${formatTs()} ${mismatch}\n`);
        const runOutput = lines.join('');
        job.output = priorOutput + runOutput;
        job.exit_code = mismatch && code === 0 ? 1 : code;
        job.finished_at = new Date().toISOString();
        // A fatal browser start/connect error means the run did no work: classify it as failed FIRST, even if an MFA marker appeared earlier,
        // so a dead browser is not shown as 'mfa_required' and the queue's profile-lock auto-retry (status 'failed' only) still fires.
        let status = hasBrowserConnectionError(runOutput)
          ? 'failed'
          : job.mfa_required
            ? 'mfa_required'
            : finalJobStatus(runOutput, code, baseCmd);
        // Strict headless mode offers no manual-login recovery (no VNC fallback),
        // so a login wall is surfaced as a plain failure instead of 'login_required'.
        if (status === 'login_required' && browserMode === 'headless') status = 'failed';
        if (mismatch) status = 'failed';
        job.status = status;
        // The bot logs symptoms, not causes: attach what they usually mean (shown in the job dialog),
        // per skipped ad where the bot names the ad, otherwise for the whole run.
        let adIssues: ReturnType<typeof extractAdIssues> = [];
        try {
          if (adIssuesWanted(status, baseCmd)) adIssues = extractAdIssues(runOutput, { workspace: job.workspace });
        } catch (err) {
          console.warn('[runner] ad issues not extracted:', err);
        }
        const hints = status === 'completed'
          ? []
          : diagnoseJobOutput(runOutput, { browserMode, visibleRun, retried: (job.retry_count ?? 0) > 0, exitCode: code, hasAdIssues: adIssues.length > 0 });
        job.hints = hints.length > 0 ? hints : undefined;
        job.ad_issues = adIssues.length > 0 ? adIssues : undefined;
      }

      resolve();

      // Kills the bot's own process group (the bot plus the Chromium it spawned, in every mode): SIGTERM first so Chromium flushes session cookies,
      // then SIGKILL after a short window. The VNC display stays up. MFA keeps the process alive; killOrphanedChromium() handles that path.
      if (pid && !job?.mfa_required) {
        try { process.kill(-pid, 'SIGTERM'); } catch { /* already gone */ }
        setTimeout(() => { try { process.kill(-pid, 'SIGKILL'); } catch { /* already gone */ } }, 2500);
      }
    }, BOT_EXIT_GRACE_MS);

    proc.on('error', (err) => {
      runEnded = true;
      if (tookBotLock) releaseBrowserLock(workspace, 'bot');
      if (job) {
        lines.push(`\nProcess error: ${err.message}\n`);
        job.output = priorOutput + lines.join('');
        job.exit_code = 1;
        job.finished_at = new Date().toISOString();
        job.status = 'failed';
      }
      resolve();
    });
  });
}
