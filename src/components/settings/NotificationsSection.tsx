'use client';

import { useState } from 'react';
import { Badge, Button, FieldHint, Input, Notice, Section, Select, Toggle, useToast } from '@/components/ui';
import { InfoTip } from '@/components/ads/AdForm/InfoTip';
import { InstallHelpModal } from '@/components/pwa/InstallHelpModal';
import { useAuth } from '@/hooks/useAuth';
import { usePushSubscription } from '@/hooks/usePushSubscription';
import { useDeviceInstall } from '@/lib/pwa/install-prompt';
import { deviceTimeZone } from '@/lib/pwa/push-device';
import { germanErrorText } from '@/lib/pwa/error-text';
import { formatDay } from '@/lib/format-date';
import { isIpad, isTouchMac } from '@/lib/pwa/platform';
import { QUOTA_WARN_PERCENTS, type BadgeSources, type PushType, type QuotaWarnPercent } from '@/lib/push/types';
import formStyles from '@/styles/settingsForm.module.scss';
import styles from './PwaSettings.module.scss';

interface ToggleRow {
  type: PushType;
  label: string;
  tip?: string;
}

const COMMON_TOGGLES: ToggleRow[] = [
  {
    type: 'action_required',
    label: 'Bot braucht mich (MFA, Login, Veröffentlichen angehalten)',
    tip: 'MFA-Code, Anmeldung oder Zahlung im Bot-Browser, und wenn das Veröffentlichen anhält: Captcha, Zahlung, Fehlläufe, volles Kontingent.',
  },
  {
    type: 'review_pending',
    label: 'KI-Antwort wartet auf Freigabe',
    tip: 'Wenn die KI im Prüfmodus einen Antwortentwurf erstellt oder eine Nachricht an dich weitergibt.',
  },
  { type: 'job_failed', label: 'Job fehlgeschlagen' },
  { type: 'job_completed', label: 'Job abgeschlossen' },
  { type: 'ad_expiring', label: 'Anzeige läuft bald ab' },
  {
    type: 'new_message',
    label: 'Neue Nachricht',
    tip: 'Der Server prüft alle ~10 Minuten auf ungelesene Nachrichten, solange eine Nachrichten-Sitzung besteht.',
  },
  { type: 'messaging_lost', label: 'Nachrichten-Verbindung getrennt' },
];

const QUOTA_WARN_OPTIONS = QUOTA_WARN_PERCENTS.map((v) => ({ value: String(v), label: `${v} %` }));

const BADGE_CHECKS: { key: keyof BadgeSources; label: string }[] = [
  { key: 'messages', label: 'Ungelesene Nachrichten' },
  { key: 'reviews', label: 'KI-Antworten zur Freigabe' },
  { key: 'actions', label: 'Bot braucht mich (MFA, Login)' },
];

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function formatSince(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `seit ${formatDay(d)}`;
}

/** Per-device notification settings; every change is saved at once (no „Speichern“ button).
 *  `open`/`onToggle` let the page's „Alle öffnen/schließen“ control it; without them it keeps its own state. */
export function NotificationsSection({ open: openProp, onToggle }: { open?: boolean; onToggle?: () => void } = {}) {
  const push = usePushSubscription();
  const install = useDeviceInstall();
  const { user } = useAuth();
  const { toast } = useToast();
  const [ownOpen, setOwnOpen] = useState(true);
  const open = openProp ?? ownOpen;
  const [busy, setBusy] = useState<'enable' | 'test' | 'disable' | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  // Switched off by the server (`PUSH_DISABLED`): nothing to configure.
  if (push.state === 'disabled') return null;

  const isAdmin = user?.role === 'admin';
  const fail = (error: unknown) => toast('error', germanErrorText(error));

  const run = async (kind: 'enable' | 'test' | 'disable', task: () => Promise<void>, success?: string) => {
    setBusy(kind);
    try {
      await task();
      if (success) toast('success', success);
    } catch (error) {
      fail(error);
    } finally {
      setBusy(null);
    }
  };

  const toggleRows: ToggleRow[] = [
    ...COMMON_TOGGLES,
    ...(isAdmin ? [{ type: 'gui_update' as const, label: 'GUI-Update verfügbar' }] : []),
    ...(isAdmin && push.multiUser
      ? [{
        type: 'others_alerts' as const,
        label: 'Fehler und Eingriffe anderer Nutzer',
        tip: 'Meldet dir fehlgeschlagene Jobs und Login-/MFA-Eingriffe aller Nutzer, mit deren Anzeigenamen. Nachrichten und Entwürfe anderer bleiben privat.',
      }]
      : []),
  ];

  const setQuietField = (patch: Partial<{ enabled: boolean; from: string; to: string }>) => {
    const next = { ...push.quiet, ...patch, tz: deviceTimeZone() };
    if (!HHMM.test(next.from) || !HHMM.test(next.to)) return;
    push.setQuiet(next).catch(fail);
  };

  const body = () => {
    if (!push.ready) return <FieldHint>Wird geprüft …</FieldHint>;

    if (push.state === 'insecure') {
      return (
        <Notice silent bordered compact tone="info" className={formStyles.noticeGap}>
          Benachrichtigungen brauchen eine gesicherte Verbindung (HTTPS). Öffne Kleinanzeigen Bot UI über eine https://-Adresse, dann lassen sie sich hier einschalten.
        </Notice>
      );
    }

    if (push.state === 'unsupported') {
      if (install.method === 'ios-share') {
        const device = isIpad(navigator.userAgent, isTouchMac()) ? 'iPad' : 'iPhone';
        return (
          <>
            <Notice silent bordered compact tone="info" className={formStyles.noticeGap}>
              {`Auf dem ${device} gibt es Benachrichtigungen erst, wenn Kleinanzeigen Bot UI zum Home-Bildschirm hinzugefügt ist. Öffne die App danach vom Home-Bildschirm und schalte sie hier ein.`}
            </Notice>
            <div className={styles.actions}>
              <Button variant="primary" size="sm" className="touchTarget" onClick={() => setHelpOpen(true)}>{"So geht's"}</Button>
            </div>
            <InstallHelpModal method="ios-share" open={helpOpen} onClose={() => setHelpOpen(false)} />
          </>
        );
      }
      return <Notice silent bordered compact tone="info" className={formStyles.noticeGap}>Dieser Browser unterstützt keine Benachrichtigungen.</Notice>;
    }

    if (push.state === 'denied') {
      return (
        <Notice silent bordered compact tone="info" className={formStyles.noticeGap}>
          Benachrichtigungen sind in den Einstellungen deines Browsers blockiert. Erlaube sie dort für diese Seite und lade die Seite danach neu.
        </Notice>
      );
    }

    const badgeAndDevices = (
      <>
        <div className={styles.group}>
          <span className={styles.groupTitle}>
            Zahl am App-Icon zählt{' '}
            <InfoTip text="Die Zahl am App-Icon ist die Summe der angehakten Punkte. Alles aus = keine Zahl." />
          </span>
          {BADGE_CHECKS.map(({ key, label }) => (
            <Toggle
              key={key}
              label={label}
              checked={push.badge[key]}
              onChange={(on) => { push.setBadge({ ...push.badge, [key]: on }).catch(fail); }}
            />
          ))}
        </div>
        {push.devices.length > 0 && (
          <div className={styles.group}>
            <span className={styles.groupTitle}>Geräte mit Benachrichtigungen</span>
            <ul className={styles.deviceList}>
              {push.devices.map((d) => (
                <li key={d.endpoint} className={styles.device}>
                  <div>
                    <div className={styles.deviceName}>
                      {d.label} {d.current && <Badge variant="success">Dieses Gerät</Badge>}
                    </div>
                    <div className={styles.deviceMeta}>{formatSince(d.created_at)}</div>
                  </div>
                  {!d.current && (
                    <Button variant="danger" size="sm" className="touchTarget" onClick={() => { push.removeDevice(d.endpoint).catch(fail); }}>Entfernen</Button>
                  )}
                </li>
              ))}
            </ul>
            {push.devices.some((d) => !d.current) && (
              <p className={styles.deviceMeta}>
                Ein Gerät, das du hier entfernst, meldet sich beim nächsten Öffnen der App dort wieder an, solange Benachrichtigungen dort eingeschaltet sind.
              </p>
            )}
          </div>
        )}
      </>
    );

    if (push.state === 'off') {
      return (
        <>
          <FieldHint>Auf diesem Gerät sind Benachrichtigungen ausgeschaltet.</FieldHint>
          <div className={styles.actions}>
            <Button variant="primary" size="sm" className="touchTarget" loading={busy === 'enable'} onClick={() => { void run('enable', push.enable); }}>
              Auf diesem Gerät einschalten
            </Button>
          </div>
          {badgeAndDevices}
        </>
      );
    }

    return (
      <>
        {toggleRows.map(({ type, label, tip }) => (
          <Toggle
            key={type}
            label={<>{label}{tip && <> <InfoTip text={tip} /></>}</>}
            checked={push.prefs[type]}
            onChange={(on) => { push.setPref(type, on).catch(fail); }}
          />
        ))}

        <Toggle
          label={<>Kontingent-Warnung <InfoTip text="Meldet dir, wenn so viel deiner kostenlosen Anzeigen bei Kleinanzeigen genutzt ist – einmal pro Überschreiten. In den Ruhezeiten kommt sie danach." /></>}
          checked={push.quotaWarn.enabled}
          onChange={(enabled) => { push.setQuotaWarn({ ...push.quotaWarn, enabled }).catch(fail); }}
        />
        {push.quotaWarn.enabled && (
          <Select
            label="Warnen ab"
            options={QUOTA_WARN_OPTIONS}
            value={String(push.quotaWarn.percent)}
            onChange={(e) => { push.setQuotaWarn({ ...push.quotaWarn, percent: Number(e.target.value) as QuotaWarnPercent }).catch(fail); }}
          />
        )}

        <Toggle
          label={<>Ruhezeiten <InfoTip text="In dieser Zeit kommen keine Benachrichtigungen – außer wenn der Bot dich braucht (MFA, Login, angehaltenes Veröffentlichen). Kontingent-Pushes warten bis zum Ende der Ruhezeit." /></>}
          checked={push.quiet.enabled}
          onChange={(enabled) => setQuietField({ enabled })}
        />
        {push.quiet.enabled && (
          <div className={styles.timeRow}>
            <Input label="Von" type="time" flush value={push.quiet.from} onChange={(e) => { if (e.target.value) setQuietField({ from: e.target.value }); }} />
            <Input label="Bis" type="time" flush value={push.quiet.to} onChange={(e) => { if (e.target.value) setQuietField({ to: e.target.value }); }} />
          </div>
        )}

        {badgeAndDevices}

        <div className={styles.actions}>
          <Button
            variant="outline"
            size="sm"
            className="touchTarget"
            loading={busy === 'test'}
            onClick={() => { void run('test', push.sendTest, 'Testbenachrichtigung gesendet – sie sollte gleich ankommen.'); }}
          >
            Testbenachrichtigung senden
          </Button>
          <Button variant="danger" size="sm" className="touchTarget" loading={busy === 'disable'} onClick={() => { void run('disable', push.disable); }}>
            Auf diesem Gerät ausschalten
          </Button>
        </div>
      </>
    );
  };

  // The meta pill mirrors the state the body explains; „disabled“ (server) never renders this component.
  const stateLabel = (): string => {
    if (push.state === 'on') return 'Aktiv';
    if (push.state === 'denied') return 'Blockiert';
    if (push.state === 'off') return 'Inaktiv';
    return 'Nicht verfügbar';
  };

  return (
    <Section
      icon="bell"
      title="Benachrichtigungen"
      desc="Hinweise auf diesem Gerät, auch wenn Kleinanzeigen Bot UI nicht geöffnet ist."
      meta={stateLabel()}
      open={open}
      onToggle={onToggle ?? (() => setOwnOpen((v) => !v))}
    >
      {body()}
    </Section>
  );
}
