import { parseRetryAfterSeconds } from './retry-after';

// The refusal cooldown of the `_actions` calls, apart from action.ts so the messaging gateway can end it
// (action.ts imports the gateway) as soon as Kleinanzeigen answers a request again.

/** After a refusal (403, 429, a block page) the workspace asks nothing for this long. */
export const KA_ACTION_COOLDOWN_MS = 10 * 60 * 1000;

// Workspace → time until which Kleinanzeigen is not asked (typing must not hammer a refusing server).
// On globalThis: the push watch runs from the instrumentation bundle, the routes from their own.
const g = globalThis as unknown as { __kaActionBlockedUntil?: Map<string, number> };
const blockedUntil = (g.__kaActionBlockedUntil ??= new Map<string, number>());

export function startKaActionCooldown(workspace: string, retryAfter: string | null): void {
  const wait = (parseRetryAfterSeconds(retryAfter) ?? 0) * 1000;
  blockedUntil.set(workspace, Date.now() + Math.max(KA_ACTION_COOLDOWN_MS, wait));
}

export const isKaActionBlocked = (workspace: string): boolean => (blockedUntil.get(workspace) ?? 0) > Date.now();

/** Kleinanzeigen answered a request again: a refusal block of the actions is over. */
export function clearKaActionCooldown(workspace: string): void {
  blockedUntil.delete(workspace);
}
