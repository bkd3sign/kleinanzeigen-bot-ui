import type { BadgeVariant } from '@/components/ui/Badge/Badge';
import type { ResponderStatus } from '@/types/message';

export type ResponderMode = 'auto' | 'review' | 'off' | 'out_of_office';

export interface ResponderBadge {
  variant: BadgeVariant;
  /** Compact label for the navigation link. */
  short: string;
  /** Verbose label for the inbox header badge. */
  long: string;
}

/**
 * Modes in which the responder is actively polling — and thus depends on a live messaging session.
 * Single source of truth: badge, MFA overlay and inbox-page gating must agree on this set.
 */
export function isResponderActive(mode: ResponderMode | undefined): boolean {
  return mode === 'auto' || mode === 'review' || mode === 'out_of_office';
}

/**
 * Whether the messaging session can currently load/serve the inbox — and thus let any responder
 * mode actually send or suggest. Cookie+HTTP mode (`browserless`) works only with a cached userId.
 */
export function canLoadInbox(status: string | undefined, hasUserId: boolean = true): boolean {
  return status === 'ready' || (status === 'browserless' && hasUserId);
}

/** Protection state shown on the badge: paused (no replies) or limited (a send limit held replies back). */
export type ResponderProtectionState = 'paused' | 'limited';

/** Short German label per pause reason (settings status line, dashboard health check). */
export const PAUSE_REASON_LABEL: Record<NonNullable<ResponderStatus['pause']>['reason'], string> = {
  needs_login: 'Anmeldung erforderlich',
  daily_limit: 'Tageslimit für automatische Anmeldungen erreicht',
  login_failed: 'automatische Anmeldung fehlgeschlagen',
  mfa: 'Bestätigungscode erforderlich',
};

export function responderProtectionState(
  status: (Pick<ResponderStatus, 'pause' | 'hourly'> & { pendingReplies: ReadonlyArray<{ status: string; limitReason?: string }> }) | undefined,
): ResponderProtectionState | undefined {
  if (!status) return undefined;
  if (status.pause) return 'paused';
  if (status.hourly.resetAt !== null) return 'limited';
  if (status.pendingReplies.some((p) => p.status === 'pending' && p.limitReason)) return 'limited';
  return undefined;
}

const MODE_LABEL: Record<Exclude<ResponderMode, 'off'>, string> = { auto: 'KI Auto', review: 'KI Review', out_of_office: 'Abwesenheit' };

/**
 * Map the responder mode to a status badge, or null when none should show. KI modes (auto/review) require an OpenRouter key; out-of-office does not.
 * A paused responder shows "Pausiert" first. Otherwise, when a mode is active but the inbox can't load, a loud red "Login" badge replaces
 * the calm mode badge.
 */
export function getResponderBadge(
  mode: ResponderMode | undefined,
  isAiAvailable: boolean,
  inboxLoadable: boolean = true,
  protection?: ResponderProtectionState,
): ResponderBadge | null {
  if (!mode || mode === 'off') return null;
  if (mode !== 'out_of_office' && !isAiAvailable) return null;
  if (protection === 'paused') return { variant: 'warning', short: 'Pausiert', long: `${MODE_LABEL[mode]} · pausiert` };
  if (!inboxLoadable) return { variant: 'danger', short: 'Login', long: 'Login' };
  if (protection === 'limited') return { variant: 'info', short: 'Limit', long: `${MODE_LABEL[mode]} · Limit` };

  switch (mode) {
    case 'auto': return { variant: 'success', short: 'Auto', long: 'KI Auto' };
    case 'review': return { variant: 'info', short: 'Review', long: 'KI Review' };
    case 'out_of_office': return { variant: 'warning', short: 'Away', long: 'Abwesenheit aktiv' };
    default: return null;
  }
}
