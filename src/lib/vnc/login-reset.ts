import { ensureProfileFreeForLaunch, resetKleinanzeigenLoginFiles } from '@/lib/bot/browser-cleanup';
import { isWorkspaceJobRunning } from '@/lib/bot/jobs';
import { stopSession } from '@/lib/messaging/gateway';
import { startVncLogin, stopVncLogin, type VncSession } from '@/lib/vnc/lifecycle';
import { clearLoginLoop } from '@/lib/vnc/loop-state';

/** The reset cannot run now (a job owns the profile, or a browser would not let go of it); nothing was deleted. */
export class LoginResetBlockedError extends Error {
  constructor(message = 'Ein Bot-Lauf ist aktiv — bitte warten, bis er fertig ist, und dann erneut zurücksetzen.') {
    super(message);
    this.name = 'LoginResetBlockedError';
  }
}

/**
 * "Kleinanzeigen-Login zurücksetzen": stop everything that holds the shared browser profile (login window, messaging browser), delete the
 * saved session and the browser's Kleinanzeigen login state (not the whole profile), and optionally open a fresh login window.
 * @returns the new login session when `restart` is set.
 */
export async function resetKleinanzeigenLogin(workspace: string, opts: { restart: boolean }): Promise<VncSession | undefined> {
  if (isWorkspaceJobRunning(workspace)) throw new LoginResetBlockedError();
  await stopVncLogin(workspace);
  stopSession(workspace);
  const { free } = await ensureProfileFreeForLaunch(workspace);
  // Stopping takes seconds: a job queued meanwhile owns the profile now, and a browser that survived every
  // kill still has the cookie database open — deleting under either would corrupt a run or be undone.
  if (isWorkspaceJobRunning(workspace)) throw new LoginResetBlockedError();
  if (!free) throw new LoginResetBlockedError('Der Browser lässt sich gerade nicht beenden — es wurde nichts zurückgesetzt. Bitte in einer Minute erneut versuchen.');
  resetKleinanzeigenLoginFiles(workspace);
  clearLoginLoop(workspace);
  return opts.restart ? startVncLogin(workspace) : undefined;
}
