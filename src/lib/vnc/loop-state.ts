/**
 * What the last VNC login attempt of a workspace ran into: a redirect loop at the Kleinanzeigen login. Kept outside the VNC session so the
 * Nachrichten page can still explain why the login did not work. `recovered`: the login data was cleared and the page reloaded once;
 * `stuck`: it looped again after that (the window offers "Zurücksetzen und neu starten").
 */
export type LoginLoopState = 'recovered' | 'stuck';

const g = globalThis as unknown as { __vncLoginLoops?: Map<string, LoginLoopState> };
if (!g.__vncLoginLoops) g.__vncLoginLoops = new Map<string, LoginLoopState>();
const states = g.__vncLoginLoops;

export function setLoginLoop(workspace: string, state: LoginLoopState): void {
  states.set(workspace, state);
}

export function getLoginLoop(workspace: string): LoginLoopState | undefined {
  return states.get(workspace);
}

export function clearLoginLoop(workspace: string): void {
  states.delete(workspace);
}
