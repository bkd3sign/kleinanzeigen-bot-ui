import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { z } from 'zod';
import { ApiError } from '@/lib/security/validation';
import type { ResponderProtection, PauseReason } from '@/types/message';
import {
  LOGINS_PER_DAY_CHOICES, REPLIES_PER_HOUR_CHOICES, REPLIES_PER_CONVERSATION_CHOICES, PROTECTION_DEFAULTS, LEGACY_PROTECTION,
} from './protection-options';
import { BLOCKED_MESSAGES, type BlockReason, type ProfileOwner } from './blocked-messages';

// YAML shape in .messaging-rules.yaml; 0 = unlimited.
const choice = (values: readonly number[]) => z.number().int().refine((n) => n === 0 || values.includes(n));
const ProtectionYaml = z.object({
  auto_relogin: z.boolean().catch(PROTECTION_DEFAULTS.autoRelogin),
  max_logins_per_day: z.number().int().refine((n) => (LOGINS_PER_DAY_CHOICES as readonly number[]).includes(n)).catch(PROTECTION_DEFAULTS.maxLoginsPerDay),
  max_replies_per_hour: choice(REPLIES_PER_HOUR_CHOICES).catch(PROTECTION_DEFAULTS.maxRepliesPerHour ?? 0),
  max_replies_per_conversation: choice(REPLIES_PER_CONVERSATION_CHOICES).catch(PROTECTION_DEFAULTS.maxRepliesPerConversation ?? 0),
});
export type ProtectionYamlShape = z.infer<typeof ProtectionYaml>;

const unlimitedToNull = (n: number): number | null => (n === 0 ? null : n);

/** Effective protection for a rules file (`null` = no file yet → new-setup defaults; no block → legacy behaviour). */
export function resolveProtection(rules: Record<string, unknown> | null): ResponderProtection {
  if (rules === null) return PROTECTION_DEFAULTS;
  if (rules.protection === undefined) return LEGACY_PROTECTION;
  const parsed = ProtectionYaml.parse(typeof rules.protection === 'object' && rules.protection !== null ? rules.protection : {});
  return {
    autoRelogin: parsed.auto_relogin,
    maxLoginsPerDay: parsed.max_logins_per_day,
    maxRepliesPerHour: unlimitedToNull(parsed.max_replies_per_hour),
    maxRepliesPerConversation: unlimitedToNull(parsed.max_replies_per_conversation),
  };
}

export function serializeProtection(p: ResponderProtection): ProtectionYamlShape {
  return {
    auto_relogin: p.autoRelogin,
    max_logins_per_day: p.maxLoginsPerDay,
    max_replies_per_hour: p.maxRepliesPerHour ?? 0,
    max_replies_per_conversation: p.maxRepliesPerConversation ?? 0,
  };
}

const oneOf = (values: readonly number[], label: string) =>
  z.number().refine((n) => values.includes(n), { message: `${label}: ungültiger Wert` });

/** Settings form payload (camelCase, null = unlimited). */
export const protectionInputSchema = z.object({
  autoRelogin: z.boolean({ message: 'Automatisch neu anmelden: ungültiger Wert' }),
  maxLoginsPerDay: oneOf(LOGINS_PER_DAY_CHOICES, 'Max. Anmeldeversuche pro Tag'),
  maxRepliesPerHour: oneOf(REPLIES_PER_HOUR_CHOICES, 'Max. Auto-Antworten pro Stunde').nullable(),
  maxRepliesPerConversation: oneOf(REPLIES_PER_CONVERSATION_CHOICES, 'Max. Auto-Antworten pro Unterhaltung').nullable(),
});

/** Write only the protection block, keeping every other rules field (no responder restart). */
export function saveProtection(workspace: string, p: ResponderProtection): void {
  const file = path.join(workspace, '.messaging-rules.yaml');
  let rules: Record<string, unknown> = {};
  try {
    const loaded = yaml.load(fs.readFileSync(file, 'utf-8'));
    if (loaded && typeof loaded === 'object') rules = loaded as Record<string, unknown>;
  } catch { /* no rules yet */ }
  rules.protection = serializeProtection(p);
  fs.writeFileSync(file, yaml.dump(rules, { flowLevel: -1, sortKeys: false }), 'utf-8');
}

// ─── Automatic login guard ────────────────────────────────────────────────────

export interface LoginGuard {
  failures: number;
  lastFailureAt: number;
  /** Local calendar day (YYYY-MM-DD) that attemptsToday belongs to. */
  day: string;
  attemptsToday: number;
}

const COOLDOWNS_MS = [15 * 60_000, 60 * 60_000];

const localDay = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const emptyLoginGuard = (): LoginGuard => ({ failures: 0, lastFailureAt: 0, day: '', attemptsToday: 0 });

export type AutoLoginDecision =
  | { allowed: true }
  | { allowed: false; reason: 'disabled' | 'daily_limit' }
  | { allowed: false; reason: 'cooldown'; nextAttemptAt: number };

/** Whether an automatic (not user-initiated) password login may run now. */
export function autoLoginDecision(guard: LoginGuard, protection: ResponderProtection, now: number): AutoLoginDecision {
  if (!protection.autoRelogin) return { allowed: false, reason: 'disabled' };
  if (guard.day === localDay(now) && guard.attemptsToday >= protection.maxLoginsPerDay) {
    return { allowed: false, reason: 'daily_limit' };
  }
  if (guard.failures > 0) {
    const nextAttemptAt = guard.lastFailureAt + COOLDOWNS_MS[Math.min(guard.failures, COOLDOWNS_MS.length) - 1];
    if (now < nextAttemptAt) return { allowed: false, reason: 'cooldown', nextAttemptAt };
  }
  return { allowed: true };
}

export function recordAutoLoginAttempt(guard: LoginGuard, now: number): LoginGuard {
  const day = localDay(now);
  return { ...guard, day, attemptsToday: guard.day === day ? guard.attemptsToday + 1 : 1 };
}

export function recordAutoLoginFailure(guard: LoginGuard, now: number): LoginGuard {
  return { ...guard, failures: guard.failures + 1, lastFailureAt: now };
}

// ─── Persisted protection state (.temp/messaging-protection.json) ────────────

export interface ProtectionState {
  loginGuard: LoginGuard;
  /** Conversations the user lifted the per-conversation limit for. */
  unlimitedConversations: string[];
}

const stateFile = (workspace: string): string => path.join(workspace, '.temp', 'messaging-protection.json');

export function readProtectionState(workspace: string): ProtectionState {
  try {
    const raw = JSON.parse(fs.readFileSync(stateFile(workspace), 'utf-8')) as Partial<ProtectionState>;
    return {
      loginGuard: { ...emptyLoginGuard(), ...raw.loginGuard },
      unlimitedConversations: Array.isArray(raw.unlimitedConversations) ? raw.unlimitedConversations.filter((c) => typeof c === 'string') : [],
    };
  } catch {
    return { loginGuard: emptyLoginGuard(), unlimitedConversations: [] };
  }
}

export function writeProtectionState(workspace: string, state: ProtectionState): void {
  fs.mkdirSync(path.dirname(stateFile(workspace)), { recursive: true });
  fs.writeFileSync(stateFile(workspace), JSON.stringify(state), 'utf-8');
}

export function updateProtectionState(workspace: string, update: (s: ProtectionState) => ProtectionState): ProtectionState {
  const next = update(readProtectionState(workspace));
  writeProtectionState(workspace, next);
  return next;
}

export function loadProtection(workspace: string): ResponderProtection {
  const file = path.join(workspace, '.messaging-rules.yaml');
  if (!fs.existsSync(file)) return resolveProtection(null);
  try {
    const rules = yaml.load(fs.readFileSync(file, 'utf-8'));
    return resolveProtection(rules && typeof rules === 'object' ? (rules as Record<string, unknown>) : {});
  } catch {
    return resolveProtection({});
  }
}

// ─── Send limits ─────────────────────────────────────────────────────────────

export type SendLimitDecision =
  | { allowed: true }
  | { allowed: false; reason: 'hourly'; resetAt: number }
  | { allowed: false; reason: 'conversation' };

/**
 * Whether the responder may auto-send one more reply.
 * @param autoSentAt send times of automatic replies (any conversation)
 */
export function sendLimitDecision(
  protection: ResponderProtection,
  autoSentAt: readonly number[],
  consecutiveInConversation: number,
  conversationUnlimited: boolean,
  now: number,
): SendLimitDecision {
  if (protection.maxRepliesPerHour !== null) {
    const inWindow = autoSentAt.filter((t) => t > now - 3_600_000).sort((a, b) => a - b);
    if (inWindow.length >= protection.maxRepliesPerHour) {
      return { allowed: false, reason: 'hourly', resetAt: inWindow[inWindow.length - protection.maxRepliesPerHour] + 3_600_000 };
    }
  }
  if (!conversationUnlimited && protection.maxRepliesPerConversation !== null &&
      consecutiveInConversation >= protection.maxRepliesPerConversation) {
    return { allowed: false, reason: 'conversation' };
  }
  return { allowed: true };
}

// ─── Error classification ────────────────────────────────────────────────────

/**
 * Thrown when the session cannot continue without the user (no automatic login allowed or it failed).
 * An ApiError (409), so API routes answer with the German reason instead of a raw 500.
 */
export class MessagingPausedError extends ApiError {
  constructor(readonly reason: PauseReason, message: string, readonly nextAttemptAt?: number) {
    super(409, message);
    this.name = 'MessagingPausedError';
  }
}

/** Kleinanzeigen answered 429; an ApiError so routes pass the status on. */
export class GatewayRateLimitError extends ApiError {
  constructor(readonly retryAfterSeconds: number | null) {
    super(429, 'Kleinanzeigen begrenzt gerade die Anfragen — bitte kurz warten.');
    this.name = 'GatewayRateLimitError';
  }
}

/**
 * Kleinanzeigen answered Node with 403 and no browser could repeat the request (transient, cookies stay).
 * `profile-busy`: a bot job or the login window holds the browser. Only the responder backs off on it (both
 * reasons); the status sync maps `profile-busy` to `deferred` and the `_actions` calls to `busy`, neither with a backoff.
 */
export class GatewayBlockedError extends ApiError {
  constructor(readonly reason: BlockReason, readonly owner?: ProfileOwner, readonly retryAt?: number) {
    super(503, reason === 'refused' ? BLOCKED_MESSAGES.refused : BLOCKED_MESSAGES[owner ?? 'bot']);
    this.name = 'GatewayBlockedError';
  }
}

/** A non-idempotent request was dispatched in the browser but its outcome is unknown; never retried automatically. */
export class GatewaySendUncertainError extends ApiError {
  constructor() {
    super(502, 'Senden unklar – bitte den Verlauf prüfen, bevor du erneut sendest.');
    this.name = 'GatewaySendUncertainError';
  }
}

export type ErrorClass =
  | { kind: 'pause'; reason: PauseReason; nextAttemptAt?: number }
  | { kind: 'rate_limit'; retryAfterMs: number | null }
  | { kind: 'transient' };

export function classifyMessagingError(err: unknown): ErrorClass {
  if (err instanceof MessagingPausedError) {
    return err.nextAttemptAt !== undefined
      ? { kind: 'pause', reason: err.reason, nextAttemptAt: err.nextAttemptAt }
      : { kind: 'pause', reason: err.reason };
  }
  if (err instanceof GatewayRateLimitError) {
    return { kind: 'rate_limit', retryAfterMs: err.retryAfterSeconds === null ? null : err.retryAfterSeconds * 1000 };
  }
  return { kind: 'transient' };
}
