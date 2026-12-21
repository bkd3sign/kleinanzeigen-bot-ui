import { describe, it, expect } from 'vitest';
import {
  resolveProtection, serializeProtection,
  autoLoginDecision, recordAutoLoginAttempt, recordAutoLoginFailure,
  sendLimitDecision, classifyMessagingError,
  MessagingPausedError, GatewayRateLimitError, GatewayBlockedError,
} from '../protection';
import { consecutiveAutoReplies, isAutoSentText } from '../auto-sent';
import { PROTECTION_DEFAULTS, LEGACY_PROTECTION } from '../protection-options';
import { handleApiError } from '@/lib/api/error-handler';
import { emptyLoginGuard } from '@/lib/store/function-datasets';

const MIN = 60_000;
const HOUR = 60 * MIN;
const noon = new Date(2026, 10, 21, 12, 0, 0).getTime();

describe('resolveProtection', () => {
  it('gives new setups the safe defaults', () => {
    expect(resolveProtection(null)).toEqual(PROTECTION_DEFAULTS);
  });

  // Existing users keep their behaviour: unlimited replies, auto re-login (now capped).
  it('keeps the old behaviour for an existing rules file without a protection block', () => {
    expect(resolveProtection({ mode: 'auto' })).toEqual(LEGACY_PROTECTION);
  });

  it('reads a saved block, 0 meaning unlimited, invalid values falling back to defaults', () => {
    const protection = resolveProtection({
      mode: 'auto',
      protection: { auto_relogin: true, max_logins_per_day: 99, max_replies_per_hour: 0, max_replies_per_conversation: 15 },
    });
    expect(protection).toEqual({ autoRelogin: true, maxLoginsPerDay: PROTECTION_DEFAULTS.maxLoginsPerDay, maxRepliesPerHour: null, maxRepliesPerConversation: 15 });
  });

  it('round-trips through the YAML shape', () => {
    const p = { autoRelogin: false, maxLoginsPerDay: 2, maxRepliesPerHour: null, maxRepliesPerConversation: 8 };
    expect(resolveProtection({ protection: serializeProtection(p) })).toEqual(p);
  });
});

describe('autoLoginDecision', () => {
  const on = { ...PROTECTION_DEFAULTS, autoRelogin: true };

  it('never logs in automatically when auto re-login is off', () => {
    expect(autoLoginDecision(emptyLoginGuard(), PROTECTION_DEFAULTS, noon)).toEqual({ allowed: false, reason: 'disabled' });
  });

  it('waits 15 min after the first failure, 60 min after the second', () => {
    let guard = recordAutoLoginFailure(recordAutoLoginAttempt(emptyLoginGuard(), noon), noon);
    expect(autoLoginDecision(guard, on, noon + 10 * MIN)).toEqual({ allowed: false, reason: 'cooldown', nextAttemptAt: noon + 15 * MIN });
    expect(autoLoginDecision(guard, on, noon + 15 * MIN)).toEqual({ allowed: true });
    guard = recordAutoLoginFailure(recordAutoLoginAttempt(guard, noon + 15 * MIN), noon + 15 * MIN);
    expect(autoLoginDecision(guard, on, noon + 30 * MIN)).toMatchObject({ reason: 'cooldown', nextAttemptAt: noon + 75 * MIN });
  });

  it('stops after the daily attempt cap until the next local day', () => {
    let guard = emptyLoginGuard();
    for (let i = 0; i < on.maxLoginsPerDay; i++) guard = recordAutoLoginAttempt(guard, noon);
    expect(autoLoginDecision(guard, on, noon + 2 * HOUR)).toEqual({ allowed: false, reason: 'daily_limit' });
    expect(autoLoginDecision(guard, on, noon + 13 * HOUR)).toEqual({ allowed: true });
  });
});

describe('consecutiveAutoReplies', () => {
  const ai = ['Ja, ist noch da.', 'Abholung ab 18 Uhr möglich.'];
  const msg = (boundness: 'INBOUND' | 'OUTBOUND', textShort: string) => ({ boundness, textShort });

  it('counts automatic replies since the seller last wrote by hand', () => {
    expect(consecutiveAutoReplies([
      msg('OUTBOUND', 'Hallo, gerne!'),
      msg('INBOUND', 'Noch da?'), msg('OUTBOUND', 'Ja, ist noch da.'),
      msg('INBOUND', 'Wann abholen?'), msg('OUTBOUND', 'Abholung ab 18 Uhr möglich.'),
      msg('INBOUND', 'Ok'),
    ], ai)).toBe(2);
  });

  it('resets once the seller replies manually', () => {
    expect(consecutiveAutoReplies([msg('OUTBOUND', 'Ja, ist noch da.'), msg('OUTBOUND', 'Selbst geschrieben'), msg('INBOUND', 'Danke')], ai)).toBe(0);
  });

  it('matches truncated previews like the chat view does', () => {
    expect(isAutoSentText('Abholung ab 18', ai)).toBe(true);
    expect(isAutoSentText('Etwas anderes', ai)).toBe(false);
  });
});

describe('sendLimitDecision', () => {
  const p = { ...PROTECTION_DEFAULTS, maxRepliesPerHour: 30, maxRepliesPerConversation: 10 };
  const sentAt = (n: number) => Array.from({ length: n }, (_, i) => noon - 50 * MIN + i * MIN);

  it('allows below both limits', () => {
    expect(sendLimitDecision(p, sentAt(5), 3, false, noon)).toEqual({ allowed: true });
  });

  it('stops at the hourly limit until the oldest send leaves the window', () => {
    expect(sendLimitDecision(p, sentAt(30), 0, false, noon)).toEqual({ allowed: false, reason: 'hourly', resetAt: noon + 10 * MIN });
  });

  it('stops at the per-conversation limit unless that conversation is unlimited', () => {
    expect(sendLimitDecision(p, [], 10, false, noon)).toEqual({ allowed: false, reason: 'conversation' });
    expect(sendLimitDecision(p, [], 10, true, noon)).toEqual({ allowed: true });
  });

  it('treats null as unlimited', () => {
    expect(sendLimitDecision(LEGACY_PROTECTION, sentAt(500), 500, false, noon)).toEqual({ allowed: true });
  });
});

describe('classifyMessagingError', () => {
  it('pauses on session, login and MFA problems', () => {
    expect(classifyMessagingError(new MessagingPausedError('needs_login', 'Kleinanzeigen-Session abgelaufen. Seite neu laden zum Re-Login.'))).toEqual({ kind: 'pause', reason: 'needs_login' });
    expect(classifyMessagingError(new MessagingPausedError('mfa', 'MFA erforderlich — Bitte den MFA-Code eingeben.'))).toEqual({ kind: 'pause', reason: 'mfa' });
    expect(classifyMessagingError(new MessagingPausedError('login_failed', 'E-Mail-Feld nicht gefunden', noon))).toEqual({ kind: 'pause', reason: 'login_failed', nextAttemptAt: noon });
    // A bare Error with login wording is no longer a pause: login failures are thrown typed.
    expect(classifyMessagingError(new Error('Login fehlgeschlagen'))).toEqual({ kind: 'transient' });
  });

  // Login states are typed: a reworded message must never turn a needed login into endless retries.
  it('recognises login states by type, not by their wording', () => {
    expect(classifyMessagingError(new MessagingPausedError('needs_login', 'Neuer Wortlaut ohne Schlüsselwörter'))).toEqual({ kind: 'pause', reason: 'needs_login' });
    expect(classifyMessagingError(new Error('Kleinanzeigen-Session abgelaufen'))).toEqual({ kind: 'transient' });
  });

  it('honours Retry-After on 429', () => {
    expect(classifyMessagingError(new GatewayRateLimitError(120))).toEqual({ kind: 'rate_limit', retryAfterMs: 120_000 });
  });

  it('only backs off on network, server and LLM errors', () => {
    expect(classifyMessagingError(new TypeError('fetch failed'))).toEqual({ kind: 'transient' });
    expect(classifyMessagingError(new Error('Gateway API Fehler: 503 Service Unavailable'))).toEqual({ kind: 'transient' });
    expect(classifyMessagingError(new Error('LLM: KI nicht erreichbar'))).toEqual({ kind: 'transient' });
    // A bot-protection block must back off, never pause as if the login were gone.
    expect(classifyMessagingError(new GatewayBlockedError('refused'))).toEqual({ kind: 'transient' });
    expect(classifyMessagingError(new GatewayBlockedError('profile-busy', 'bot'))).toEqual({ kind: 'transient' });
  });
});

// Inbox loads and sends hit these errors too; a raw 500 would hide the reason from the user.
describe('API status of protection errors', () => {
  it('answers 409 with the German reason when the session is paused', async () => {
    const res = handleApiError(new MessagingPausedError('daily_limit', 'Tageslimit für automatische Anmeldungen erreicht'));
    expect(res.status).toBe(409);
    expect((await res.json()).detail).toBe('Tageslimit für automatische Anmeldungen erreicht');
  });

  it('passes Kleinanzeigen rate limits on as 429', () => {
    expect(handleApiError(new GatewayRateLimitError(30)).status).toBe(429);
  });
});
