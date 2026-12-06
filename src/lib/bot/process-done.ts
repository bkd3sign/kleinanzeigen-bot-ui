import type { EventEmitter } from 'events';
import { constants } from 'os';

/**
 * Call `onDone(code, signal)` once when a child process is finished. 'close' waits for ALL stdio
 * pipes; a Chromium the bot spawned inherits them and can outlive the bot, leaving the job
 * "running" after its last log line. So 'exit' also finishes the job after `graceMs` (pipes can drain first).
 */
export function onProcessDone(
  proc: EventEmitter,
  onDone: (code: number | null, signal: NodeJS.Signals | null) => void,
  graceMs: number,
): void {
  let done = false;
  let graceTimer: NodeJS.Timeout | undefined;
  const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
    if (done) return;
    done = true;
    clearTimeout(graceTimer);
    onDone(code, signal);
  };
  proc.on('exit', (code: number | null, signal?: NodeJS.Signals | null) => {
    graceTimer = setTimeout(() => finish(code, signal ?? null), graceMs);
  });
  proc.on('close', (code: number | null, signal?: NodeJS.Signals | null) => finish(code, signal ?? null));
}

/** Exit code as a shell reports it: a death by signal becomes 128 + its number (SIGILL → 132). */
export function normalizeExitCode(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) return code;
  const signalNumber = signal ? constants.signals[signal] : undefined;
  return signalNumber ? 128 + signalNumber : 1;
}

interface ExecFailure {
  /** Exit code as a shell reports it (132 = SIGILL, 126 = not executable). */
  exitCode: number;
  /** German one-liner for the job log: exit code or signal, timeout/permission, last stderr lines. */
  detail: string;
}

/** Turns the error execFile rejects with into the exit code and a readable cause for the job log. */
export function describeExecFailure(err: unknown): ExecFailure {
  const e = (err ?? {}) as { code?: unknown; signal?: NodeJS.Signals | null; killed?: boolean; stderr?: unknown };
  // A string code is a spawn error (EACCES: no execute permission, e.g. a noexec mount; ENOENT: missing).
  if (typeof e.code === 'string') {
    return { exitCode: e.code === 'EACCES' ? 126 : 127, detail: `Start nicht möglich (${e.code})` };
  }
  const signal = e.signal ?? null;
  const exitCode = normalizeExitCode(typeof e.code === 'number' ? e.code : null, signal);
  const parts = [signal ? `Exit-Code ${exitCode} (Signal ${signal})` : `Exit-Code ${exitCode}`];
  if (e.killed && signal === 'SIGTERM') parts.push('Zeitüberschreitung');
  const stderr = String(e.stderr ?? '').trim().split('\n').filter(Boolean).slice(-3).join(' | ');
  if (stderr) parts.push(stderr);
  return { exitCode, detail: parts.join(' — ') };
}
