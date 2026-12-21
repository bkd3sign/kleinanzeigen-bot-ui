'use client';

import { Select, Notice, Section, FieldHint, Toggle } from '@/components/ui';
import { PublishQueuesOverview } from '@/components/admin/PublishQueuesOverview';
import { InfoTip } from '@/components/ads/AdForm/InfoTip';
import {
  PER_WINDOW_VALUES,
  WINDOW_HOURS_VALUES,
  RESUME_AT_PERCENT_VALUES,
  CAPTCHA_RESUME_HOURS_VALUES,
  type PublishLimitSettings,
} from '@/lib/publish-throttle/limits';
import formStyles from '@/styles/settingsForm.module.scss';

/** Stored shape of `publish_limit` as GET/PUT /api/system/config carry it. */
export interface StoredPublishLimit {
  enabled: PublishLimitSettings['enabled'];
  per_window: PublishLimitSettings['perWindow'];
  window_hours: PublishLimitSettings['windowHours'];
  scope: PublishLimitSettings['scope'];
  resume_at_percent: PublishLimitSettings['resumeAtPercent'];
  captcha_resume_hours: PublishLimitSettings['captchaResumeHours'];
}

/** Read-only server facts the section shows (from GET /api/system/config). */
export interface PublishLimitMeta {
  accounts: number;
  auto_restart: boolean;
  restart_delay: string;
}

interface PublishLimitSectionProps {
  value: StoredPublishLimit;
  /** The persisted state as loaded; keeps the summary truthful while the draft differs. */
  saved: StoredPublishLimit;
  onChange: (value: StoredPublishLimit) => void;
  meta: PublishLimitMeta;
  open: boolean;
  onToggle: () => void;
}

const sameLimit = (a: StoredPublishLimit, b: StoredPublishLimit): boolean =>
  a.enabled === b.enabled && a.per_window === b.per_window && a.window_hours === b.window_hours
  && a.scope === b.scope && a.resume_at_percent === b.resume_at_percent && a.captcha_resume_hours === b.captcha_resume_hours;

const NO_LIMIT = 'none';

const PER_WINDOW_OPTIONS = [
  { value: NO_LIMIT, label: 'Kein Limit' },
  ...PER_WINDOW_VALUES.map((n) => ({ value: String(n), label: String(n) })),
];
const WINDOW_OPTIONS = WINDOW_HOURS_VALUES.map((h) => ({ value: String(h), label: `${h} h` }));
const SCOPE_OPTIONS = [
  { value: 'shared', label: 'Alle Konten zusammen' },
  { value: 'account', label: 'Jedes Konto einzeln' },
];
const RESUME_OPTIONS = RESUME_AT_PERCENT_VALUES.map((p) => ({
  value: String(p),
  label: p === 100 ? 'Sobald 1 Platz frei' : `≤ ${p} %`,
}));
const CAPTCHA_RESUME_OPTIONS = CAPTCHA_RESUME_HOURS_VALUES.map((h) => ({
  value: String(h),
  label: h === 0 ? 'Nie – nur mit „Jetzt fortsetzen“' : `Nach ${h} h`,
}));

/** The summary of one state, without the "Aktuell" claim (used for both draft and saved). */
function limitText(value: StoredPublishLimit, accounts: number): string {
  if (!value.enabled) return 'Aus';
  if (value.per_window === null) return 'kein Limit · Kontingent-Bremse aktiv';
  const n = value.per_window;
  const konten = `${accounts} ${accounts === 1 ? 'Konto' : 'Konten'}`;
  return value.scope === 'account'
    ? `bis zu ${n} Anzeigen alle ${value.window_hours} h pro Konto (${accounts * n} insgesamt)`
    : `bis zu ${n} Anzeigen alle ${value.window_hours} h, insgesamt (${konten})`;
}

/** The summary line under the fields: the saved state is "Aktuell", the draft appears as unsaved as long as it differs. */
function summarize(value: StoredPublishLimit, saved: StoredPublishLimit, accounts: number): string[] {
  if (sameLimit(value, saved)) return [`Aktuell: ${limitText(saved, accounts)}`];
  return [
    `Ungespeichert: ${limitText(value, accounts)}`,
    `Aktuell (gespeichert): ${limitText(saved, accounts)}`,
  ];
}

/** The section's collapsed summary: the draft with an unsaved marker while it differs from the saved state. */
function metaOf(value: StoredPublishLimit, saved: StoredPublishLimit): string {
  if (!value.enabled) return sameLimit(value, saved) ? 'Aus' : 'Aus · ungespeichert';
  const base = value.per_window !== null ? `${value.per_window} pro ${value.window_hours} h` : 'Kein Limit';
  return sameLimit(value, saved) ? base : `${base} · ungespeichert`;
}

/** Admin settings of the publish protection; the page owns the value and saves it with the other settings. */
export function PublishLimitSection({ value, saved, onChange, meta, open, onToggle }: PublishLimitSectionProps) {
  const multiUser = meta.accounts > 1;
  const limited = value.per_window !== null;

  return (
    <Section
      icon="publish"
      title="Veröffentlichungs-Limit"
      desc="Schützt vor zu vielen Veröffentlichungen: Zeitfenster-Limit, Kontingent-Bremse und Pausen nach Fehlern. Weitere Anzeigen warten und starten automatisch."
      meta={metaOf(value, saved)}
      open={open}
      onToggle={onToggle}
    >
      <Toggle
        label={<>Veröffentlichungs-Schutz <InfoTip text="Aus: Anzeigen werden sofort veröffentlicht, ohne Limit, Kontingent-Bremse oder Pause nach einem Captcha oder Fehler. An: die Einstellungen unten gelten, weitere Anzeigen warten in einer Warteschlange." /></>}
        checked={value.enabled}
        onChange={(enabled) => onChange({ ...value, enabled })}
      />
      {value.enabled && (
        <>
          {meta.auto_restart && (
            <Notice tone="warning" compact>
              Bot-Einstellung `captcha.auto_restart` ist an – nach einem Captcha wartet der Bot bis zu {meta.restart_delay} im laufenden Job, startet denselben Befehl immer wieder und veröffentlicht Anzeigen erneut, die in diesem Lauf (`--ads=all`) schon online gingen. Das umgeht das Veröffentlichungs-Limit. Empfohlen: aus.
            </Notice>
          )}
          <div className={multiUser ? formStyles.rowThree : formStyles.row}>
            <Select
              label={<>Anzeigen pro Zeitfenster <InfoTip text={'Gehört zu „Zeitfenster“: so viele Anzeigen gehen raus, der Rest wartet, bis das Zeitfenster wieder Platz hat.\n\nErfahrungswert: ab etwa 25 Anzeigen am Stück kommt meist ein Captcha.'} /></>}
              options={PER_WINDOW_OPTIONS}
              value={limited ? String(value.per_window) : NO_LIMIT}
              onChange={(e) => onChange({ ...value, per_window: e.target.value === NO_LIMIT ? null : (Number(e.target.value) as StoredPublishLimit['per_window']) })}
            />
            <Select
              label={<>Zeitfenster <InfoTip text={'Gehört zu „Anzeigen pro Zeitfenster“: z. B. 25 Anzeigen in 2 h.\n\nIst die Zahl erreicht, wartet der Rest, bis die ältesten Anzeigen aus den letzten 2 h herausfallen.'} /></>}
              options={WINDOW_OPTIONS}
              value={String(value.window_hours)}
              onChange={(e) => onChange({ ...value, window_hours: Number(e.target.value) as StoredPublishLimit['window_hours'] })}
              disabled={!limited}
            />
            {multiUser && (
              <Select
                label={<>Limit gilt für <InfoTip text={'Jedes Konto einzeln: eigenes Limit, ein Captcha hält nur dieses Konto an.\n\nAlle Konten zusammen: ein gemeinsames Limit, ein Captcha hält alle Konten an (z. B. bei gleicher IP).'} /></>}
                options={SCOPE_OPTIONS}
                value={value.scope}
                onChange={(e) => onChange({ ...value, scope: e.target.value as StoredPublishLimit['scope'] })}
              />
            )}
          </div>
          <div className={formStyles.row}>
            <Select
              label={<>Wieder veröffentlichen ab Kontingent <InfoTip text={'Kontingent kostenloser Anzeigen bei Kleinanzeigen, nicht das Limit dieser App.\n\nWartende Anzeigen starten wieder, sobald es höchstens so weit belegt ist.'} /></>}
              options={RESUME_OPTIONS}
              value={String(value.resume_at_percent)}
              onChange={(e) => onChange({ ...value, resume_at_percent: Number(e.target.value) as StoredPublishLimit['resume_at_percent'] })}
            />
            <Select
              label={<>Nach Captcha automatisch fortsetzen <InfoTip text={'Nach einem Captcha pausiert die Warteschlange. Hier geht sie nach dieser Zeit einmal von selbst weiter.\n\nBei einem zweiten Captcha danach bleibt sie angehalten, bis jemand „Jetzt fortsetzen“ wählt.'} /></>}
              options={CAPTCHA_RESUME_OPTIONS}
              value={String(value.captcha_resume_hours)}
              onChange={(e) => onChange({ ...value, captcha_resume_hours: Number(e.target.value) as StoredPublishLimit['captcha_resume_hours'] })}
            />
          </div>
          <FieldHint>{summarize(value, saved, meta.accounts).map((line) => <span key={line}>{line}</span>)}</FieldHint>
          <PublishQueuesOverview enabled={open} />
        </>
      )}
    </Section>
  );
}
