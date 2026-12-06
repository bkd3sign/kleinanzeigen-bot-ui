import type { ChildProcess } from 'child_process';

/** How long a browser gets to exit after SIGTERM before its process group is killed. */
export const BROWSER_TERM_GRACE_MS = 3000;

/**
 * Stop a Chromium this app spawned in its own process group. SIGTERM goes to the MAIN process only (it flushes the cookie database; helpers
 * exit at once); whatever is left of the group is killed once the main process is gone, or after the grace period when it ignores SIGTERM.
 * Resolves when the main process has exited or the grace period is over, so a caller owning the browser's display can stop it afterwards.
 */
export function stopBrowserProcess(proc: ChildProcess): Promise<void> {
  const pid = proc.pid;
  if (!pid) return Promise.resolve();
  const sweep = (): void => { try { process.kill(-pid, 'SIGKILL'); } catch { /* group already gone */ } };
  try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => { sweep(); resolve(); }, BROWSER_TERM_GRACE_MS);
    timer.unref();
    proc.once('exit', () => { clearTimeout(timer); sweep(); resolve(); });
  });
}
