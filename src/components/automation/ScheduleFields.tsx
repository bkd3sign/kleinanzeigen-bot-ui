'use client';

import { useState } from 'react';
import { FieldLabel, Input, Select } from '@/components/ui';
import { InfoTip } from '@/components/ads/AdForm/InfoTip';
import { BotSupportWarning, DRAFTS_DOWNLOAD_FEATURE } from '@/components/bot/BotSupportWarning/BotSupportWarning';
import { isPublishCommand, readMaxAdsText } from '@/lib/bot/schedule-max-ads';
import { buildCron, parseCron, minuteChoices, SCHEDULE_KINDS, WEEKDAY_NAMES, type ScheduleKind, type ScheduleSpec } from '@/lib/bot/cron-label';
import styles from './AutomationPage.module.scss';

interface CommandOption {
  value: string;
  label: string;
  adminOnly: boolean;
}

export const ALL_COMMAND_OPTIONS: CommandOption[] = [
  // Publish
  { value: 'publish --ads=new', label: 'Publish: Neue Anzeigen', adminOnly: false },
  { value: 'publish --ads=due', label: 'Publish: Fällige Anzeigen', adminOnly: false },
  { value: 'publish --ads=changed', label: 'Publish: Geänderte Anzeigen', adminOnly: false },
  { value: 'publish --ads=all', label: 'Publish: Alle Anzeigen', adminOnly: false },
  // Update
  { value: 'update --ads=changed', label: 'Update: Geänderte Anzeigen', adminOnly: false },
  { value: 'update --ads=all', label: 'Update: Alle Anzeigen', adminOnly: false },
  // Download
  { value: 'download --ads=new', label: 'Download: Neue Anzeigen', adminOnly: false },
  { value: 'download --ads=all', label: 'Download: Alle Anzeigen', adminOnly: false },
  { value: 'download --ads=drafts', label: 'Download: Online-Entwürfe', adminOnly: false },
  // Draft & Sync (non-destructive cycle before publishing)
  { value: 'draft --ads=new', label: 'Draft: Neue Anzeigen (KA-Entwurf)', adminOnly: false },
  { value: 'sync-status --ads=all', label: 'Sync: Online-Status abgleichen', adminOnly: false },
  { value: 'extend --ads=all', label: 'Extend: Alle Anzeigen verlängern', adminOnly: false },
  { value: 'verify --verbose', label: 'Verify: Anzeigen prüfen', adminOnly: false },
  // Admin only
  { value: 'update-check', label: 'System: Auf Bot-Updates prüfen', adminOnly: true },
  { value: 'update-content-hash', label: 'System: Content-Hashes aktualisieren', adminOnly: true },
  { value: 'diagnose', label: 'System: Browser-Diagnose', adminOnly: true },
];

const CUSTOM_COMMAND = '__custom__';
const DEFAULT_TIME = '08:00';
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: String(h).padStart(2, '0') }));
// Monday first, Sunday last (cron weekday 0)
const WEEKDAY_OPTIONS = [1, 2, 3, 4, 5, 6, 0].map((d) => ({ value: String(d), label: WEEKDAY_NAMES[d] }));

/** Spec for a newly picked rhythm, keeping the time (and for custom the current expression). */
function specForKind(kind: ScheduleKind, prev: ScheduleSpec): ScheduleSpec {
  const time = 'time' in prev ? prev.time : DEFAULT_TIME;
  switch (kind) {
    case 'hours': return { kind, hours: 6 };
    case 'daily': return { kind, time };
    case 'weekly': return { kind, weekday: 1, time };
    case 'days': return { kind, days: 3, time };
    case 'monthly': return { kind, monthDays: [1, 15], time };
    case 'custom': return { kind, cron: buildCron(prev) ?? '' };
  }
}

interface ScheduleFieldsProps {
  commandOptions: CommandOption[];
  command: string;
  onCommandChange: (command: string) => void;
  /** Expression to start from (existing schedule or the new-schedule default). */
  initialCron: string;
  /** Valid cron for the current fields, or null while a field is out of range. */
  onCronChange: (cron: string | null) => void;
  /** Text of the per-run cap field (publish commands only; '' = unlimited). */
  maxAds: string;
  onMaxAdsChange: (text: string) => void;
}

/** Command + rhythm fields, shared by the new-schedule form and the edit panel. */
export function ScheduleFields({ commandOptions, command, onCommandChange, initialCron, onCronChange, maxAds, onMaxAdsChange }: ScheduleFieldsProps) {
  const [spec, setSpec] = useState<ScheduleSpec>(() => parseCron(initialCron));
  // Raw text so "1, " can be typed before it parses into a list of days.
  const [monthText, setMonthText] = useState(() => (spec.kind === 'monthly' ? spec.monthDays.join(', ') : '1, 15'));
  const knownCommand = commandOptions.some((o) => o.value === command);

  const update = (next: ScheduleSpec): void => {
    setSpec(next);
    onCronChange(buildCron(next));
  };

  const timeInput = 'time' in spec && (() => {
    const [hour, minute] = spec.time.split(':').map(Number);
    const setTime = (h: number, m: number): void =>
      update({ ...spec, time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` });
    return (
      <div>
        <FieldLabel as="span">Uhrzeit</FieldLabel>
        <div className={styles.timeRow}>
          <div className={styles.timePart}>
            <Select
              aria-label="Stunde"
              value={String(hour)}
              onChange={(e) => setTime(Number(e.target.value), minute)}
              options={HOUR_OPTIONS}
            />
          </div>
          <span className={styles.timeSeparator}>:</span>
          <div className={styles.timePart}>
            <Select
              aria-label="Minute"
              value={String(minute)}
              onChange={(e) => setTime(hour, Number(e.target.value))}
              options={minuteChoices(minute).map((m) => ({ value: String(m), label: String(m).padStart(2, '0') }))}
            />
          </div>
        </div>
      </div>
    );
  })();

  return (
    <>
      <div className={styles.editRow}>
        <BotSupportWarning
          command={command}
          feature={DRAFTS_DOWNLOAD_FEATURE}
        >
          {({ warning }) => (
            <Select
              label="Befehl"
              value={knownCommand ? command : CUSTOM_COMMAND}
              onChange={(e) => { if (e.target.value !== CUSTOM_COMMAND) onCommandChange(e.target.value); }}
              warning={warning}
              options={[
                ...commandOptions.map((opt) => ({ value: opt.value, label: opt.adminOnly ? `* ${opt.label}` : opt.label })),
                ...(knownCommand ? [] : [{ value: CUSTOM_COMMAND, label: `${command} (benutzerdefiniert)` }]),
              ]}
            />
          )}
        </BotSupportWarning>
        <Select
          label="Rhythmus"
          value={spec.kind}
          onChange={(e) => {
            const next = specForKind(e.target.value as ScheduleKind, spec);
            if (next.kind === 'monthly') setMonthText(next.monthDays.join(', '));
            update(next);
          }}
          options={SCHEDULE_KINDS.map((k) => ({ value: k.kind, label: k.label }))}
        />
      </div>

      <div className={styles.detailRow}>
        {spec.kind === 'hours' && (
          <Input
            label="Alle … Stunden"
            type="number"
            min={1}
            max={23}
            value={spec.hours}
            onChange={(e) => update({ ...spec, hours: Number(e.target.value) })}
            error={buildCron(spec) ? undefined : 'Bitte 1–23 eingeben'}
            hint="1–23, jeweils zur vollen Stunde"
          />
        )}
        {spec.kind === 'weekly' && (
          <Select
            label="Wochentag"
            value={String(spec.weekday)}
            onChange={(e) => update({ ...spec, weekday: Number(e.target.value) })}
            options={WEEKDAY_OPTIONS}
          />
        )}
        {spec.kind === 'days' && (
          <Input
            label="Alle … Tage"
            type="number"
            min={2}
            max={31}
            value={spec.days}
            onChange={(e) => update({ ...spec, days: Number(e.target.value) })}
            error={buildCron(spec) ? undefined : 'Bitte 2–31 eingeben'}
            hint="Zählt ab dem 1. jedes Monats – am Monatswechsel kann der Abstand kürzer sein."
          />
        )}
        {spec.kind === 'monthly' && (
          <Input
            label="Tage im Monat"
            value={monthText}
            onChange={(e) => {
              setMonthText(e.target.value);
              const days = e.target.value.split(',').map((d) => d.trim()).filter(Boolean).map(Number);
              update({ ...spec, monthDays: days });
            }}
            error={buildCron(spec) ? undefined : 'Bitte Tage von 1–31 angeben, z. B. 1, 15'}
            hint="z. B. 1, 15"
          />
        )}
        {spec.kind === 'custom' && (
          <Input
            label="Cron-Ausdruck"
            value={spec.cron}
            onChange={(e) => update({ ...spec, cron: e.target.value })}
            error={buildCron(spec) ? undefined : 'Ungültiger Cron-Ausdruck'}
            hint="Format: Minute Stunde Tag Monat Wochentag (z. B. 0 8 * * *)"
          />
        )}
        {timeInput}
      </div>

      {isPublishCommand(command) && (
        <div className={styles.maxAdsRow}>
          <Input
            label={<>Max. Anzeigen pro Lauf <InfoTip text="Begrenzt, wie viele Anzeigen dieser Zeitplan bei einem Lauf veröffentlicht. Die übrigen bleiben liegen und kommen beim nächsten Lauf dran, sie werden nicht vorgemerkt. Reihenfolge wie beim Bot. Ist das Veröffentlichungs-Limit an, gehen die ausgewählten Anzeigen danach im Takt des Limits raus." /></>}
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            placeholder="Unbegrenzt"
            value={maxAds}
            onChange={(e) => onMaxAdsChange(e.target.value)}
            error={readMaxAdsText(maxAds).valid ? undefined : 'Bitte eine ganze Zahl von 1 bis 500 eingeben oder leer lassen'}
          />
        </div>
      )}
    </>
  );
}
