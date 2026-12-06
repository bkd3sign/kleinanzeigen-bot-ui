'use client';

import Link from 'next/link';
import { Badge, FieldHint, Select, Toggle } from '@/components/ui';
import { InfoTip } from '@/components/ads/AdForm/InfoTip';
import { useResponderStatus } from '@/hooks/useMessages';
import { localClock } from '@/lib/format-date';
import { LOGINS_PER_DAY_CHOICES, REPLIES_PER_CONVERSATION_CHOICES, REPLIES_PER_HOUR_CHOICES } from '@/lib/messaging/protection-options';
import { PAUSE_REASON_LABEL } from '@/lib/messaging/responderBadge';
import type { ResponderProtection } from '@/types/message';
import styles from '@/styles/settingsForm.module.scss';

const UNLIMITED = 'unlimited';
const limitOptions = (choices: readonly number[]) => [
  ...choices.map((n) => ({ value: String(n), label: String(n) })),
  { value: UNLIMITED, label: 'Unbegrenzt' },
];
const toLimit = (value: string): number | null => (value === UNLIMITED ? null : Number(value));
const fromLimit = (value: number | null): string => (value === null ? UNLIMITED : String(value));

/** Paused responder: a line under the mode select of Konto → KI-Nachrichten, with the way to the messages. */
export function ResponderStatusLine() {
  const { data: status } = useResponderStatus();
  if (!status?.running || !status.pause) return null;
  return (
    <div className={`${styles.statusLine} ${styles.statusLineDanger}`}>
      Pausiert seit {localClock(status.pause.since)} — {PAUSE_REASON_LABEL[status.pause.reason]}. <Link href="/messages">Zu den Nachrichten</Link>
    </div>
  );
}

/** Running responder: a status badge right on the mode select's label row. */
export function ResponderActiveBadge() {
  const { data: status } = useResponderStatus();
  if (!status?.running || status.pause) return null;
  const lastPoll = localClock(status.lastPoll || null);
  return <Badge variant="success" dot>Aktiv{lastPoll ? ` — letzter Abruf ${lastPoll}` : ''}</Badge>;
}

interface Props {
  value: ResponderProtection;
  onChange: (next: ResponderProtection) => void;
}

/** Body of the "Nachrichten-Schutz" box in Konto → KI-Nachrichten: login guard and send limits. */
export function ResponderProtectionSettings({ value, onChange }: Props) {
  const set = (patch: Partial<ResponderProtection>) => onChange({ ...value, ...patch });

  return (
    <>
      <FieldHint>
        Begrenzt automatische Anmeldungen und Auto-Antworten, damit Kleinanzeigen das Konto nicht wegen auffälligen Verhaltens sperrt. Über dem Limit werden Antworten als Vorschlag gesammelt statt gesendet.
      </FieldHint>
      <Toggle
        label={<>Automatisch neu anmelden <InfoTip text={'Aus (empfohlen): Die App nutzt nur gespeicherte Cookies und pausiert die Auto-Antwort, wenn sie ablaufen — bis du dich selbst anmeldest.\n\nAn: Die App meldet sich mit deinem Passwort selbst neu an, höchstens so oft pro Tag wie unten eingestellt, mit Pausen von 15 bzw. 60 Minuten nach Fehlschlägen.'} /></>}
        checked={value.autoRelogin}
        onChange={(autoRelogin) => set({ autoRelogin })}
      />
      <div className={styles.row}>
        {value.autoRelogin && (
          <Select
            label={<>Max. Anmeldeversuche pro Tag <InfoTip text="Danach pausiert die Auto-Antwort bis zur manuellen Anmeldung. Endlose Versuche führen schnell zu einer Sperre." /></>}
            options={LOGINS_PER_DAY_CHOICES.map((n) => ({ value: String(n), label: String(n) }))}
            value={String(value.maxLoginsPerDay)}
            onChange={(e) => set({ maxLoginsPerDay: Number(e.target.value) })}
          />
        )}
        <Select
          label={<>Max. Auto-Antworten pro Stunde <InfoTip text="Gilt für alle Unterhaltungen zusammen. Darüber hinaus werden KI-Antworten als Vorschlag gesammelt statt gesendet." /></>}
          options={limitOptions(REPLIES_PER_HOUR_CHOICES)}
          value={fromLimit(value.maxRepliesPerHour)}
          onChange={(e) => set({ maxRepliesPerHour: toLimit(e.target.value) })}
        />
        <Select
          label={<>Max. Auto-Antworten pro Unterhaltung <InfoTip text="KI-Antworten in Folge ohne dein Eingreifen. Schreibst du selbst in der Unterhaltung, beginnt die Zählung neu. Im Chat lässt sich das Limit pro Unterhaltung aufheben." /></>}
          options={limitOptions(REPLIES_PER_CONVERSATION_CHOICES)}
          value={fromLimit(value.maxRepliesPerConversation)}
          onChange={(e) => set({ maxRepliesPerConversation: toLimit(e.target.value) })}
        />
      </div>
    </>
  );
}
