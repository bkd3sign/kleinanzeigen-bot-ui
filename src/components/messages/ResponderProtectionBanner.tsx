'use client';

import { useCallback } from 'react';
import { Badge, Button, PageAction, UiIcon, useToast } from '@/components/ui';
import { BotBanner } from '@/components/bot/BotBanner';
import { useResponderStatus, useResponderControl, useStartMessaging } from '@/hooks/useMessages';
import { isResponderActive } from '@/lib/messaging/responderBadge';
import { localClock } from '@/lib/format-date';
import type { ResponderStatus } from '@/types/message';

// Backoff hints appear only once errors repeat — a single failed poll is noise.
const BACKOFF_HINT_AFTER = 2;

/** Title, description and tone for a paused responder; shared by the inbox banner and the login view. */
export function describePause(status: ResponderStatus): { title: string; description: string; tone: 'danger' | 'warning' } | null {
  const pause = status.pause;
  if (!pause) return null;
  const since = localClock(pause.since);
  const silent = since ? ` Seit ${since} werden keine Nachrichten beantwortet.` : '';
  switch (pause.reason) {
    case 'mfa':
      return { tone: 'warning', title: 'Auto-Antwort pausiert — Bestätigungscode erforderlich', description: `Kleinanzeigen verlangt einen Code.${silent}` };
    case 'login_failed': {
      const next = localClock(pause.nextAttemptAt);
      return {
        tone: 'danger',
        title: 'Auto-Antwort pausiert — automatische Anmeldung fehlgeschlagen',
        description: `Kleinanzeigen hat die Anmeldung abgelehnt (z. B. Captcha oder IP-Sperre).${next ? ` Nächster automatischer Versuch um ${next}.` : ''}${silent}`,
      };
    }
    case 'daily_limit':
      return {
        tone: 'danger',
        title: 'Auto-Antwort pausiert — Anmeldung erforderlich',
        description: `Das Tageslimit für automatische Anmeldungen ist erreicht.${silent}`,
      };
    default:
      return {
        tone: 'danger',
        title: 'Auto-Antwort pausiert — Anmeldung erforderlich',
        description: status.protection.autoRelogin
          ? `Die Session ist abgelaufen. Die App meldet sich beim nächsten Abruf automatisch neu an.${silent}`
          : `Um eine Sperre zu vermeiden, meldet sich die App nicht selbst mit deinem Passwort an.${silent}`,
      };
  }
}

/** Inbox banner explaining why the auto-responder pauses, backs off or holds replies back. */
export function ResponderProtectionBanner() {
  const { data: status } = useResponderStatus();
  const start = useStartMessaging();
  const control = useResponderControl();
  const { toast } = useToast();

  const handleLogin = useCallback(() => {
    start.mutate(undefined, { onError: (err) => toast('error', (err as Error).message || 'Anmeldung fehlgeschlagen') });
  }, [start, toast]);

  const handleLiftHourly = useCallback(() => {
    control.mutate({ action: 'lift_hourly_limit' }, { onError: (err) => toast('error', (err as Error).message) });
  }, [control, toast]);

  if (!status || !isResponderActive(status.mode)) return null;

  const pause = describePause(status);
  if (pause) {
    return (
      <BotBanner tone={pause.tone} title={pause.title} description={pause.description}>
        {status.pause?.reason !== 'mfa' && (
          <Button variant="primary" size="sm" loading={start.isPending} disabled={start.isPending} onClick={handleLogin}>
            Jetzt anmelden
          </Button>
        )}
      </BotBanner>
    );
  }

  if (status.backoff && status.backoff.consecutiveErrors >= BACKOFF_HINT_AFTER) {
    const next = localClock(status.backoff.nextPollAt);
    return (
      <BotBanner
        tone="info"
        title={status.backoff.kind === 'rate_limit' ? 'Kleinanzeigen begrenzt gerade die Anfragen' : 'Kleinanzeigen gerade nicht erreichbar'}
        description={`${status.backoff.consecutiveErrors} Abrufe in Folge fehlgeschlagen.${next ? ` Nächster Versuch um ${next}` : ''} — die Auto-Antwort bleibt an.`}
      />
    );
  }

  return null;
}

/** Page-head actions while the hourly reply limit holds replies back: a status label and „Limit aufheben“.
 *  Nothing while the limit is not reached. */
export function ResponderLimitActions() {
  const { data: status } = useResponderStatus();
  const control = useResponderControl();
  const { toast } = useToast();

  const handleLift = useCallback(() => {
    control.mutate({ action: 'lift_hourly_limit' }, { onError: (err) => toast('error', (err as Error).message) });
  }, [control, toast]);

  if (!status || !isResponderActive(status.mode) || status.hourly.resetAt === null || status.hourly.limit === null) return null;

  const until = localClock(status.hourly.resetAt);
  const waiting = status.pendingReplies.filter((p) => p.status === 'pending' && p.limitReason).length;
  const detail = `Weitere KI-Antworten werden bis ${until} als Vorschlag gesammelt statt gesendet.${waiting > 0 ? ` ${waiting} ${waiting === 1 ? 'Vorschlag wartet' : 'Vorschläge warten'} in den Unterhaltungen.` : ''}`;

  return (
    <>
      <Badge variant="warning" dot title={detail}>{`Limit ${status.hourly.limit}/h erreicht · bis ${until}`}</Badge>
      <PageAction loading={control.isPending} disabled={control.isPending} onClick={handleLift} title="Limit aufheben (unbegrenzt)">
        {!control.isPending && (
          <UiIcon name="lockOpen" />
        )}
        Limit aufheben
      </PageAction>
    </>
  );
}
