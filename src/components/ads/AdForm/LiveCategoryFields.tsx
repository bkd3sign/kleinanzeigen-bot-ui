'use client';

import type { ReactNode } from 'react';
import { Badge, Button, Input, LinkButton, Notice, Select } from '@/components/ui';
import { Spinner } from '@/components/ui/Spinner/Spinner';
import { useCategoryFields } from '@/hooks/useCategoryFields';
import { isEditableField } from '@/lib/bot/category-fields-client';
import { formatDayMonth } from '@/lib/format-date';
import type { CategoryField } from '@/types/category-fields';
import styles from './AdForm.module.scss';

type AttrValues = Record<string, string>;

export const LIVE_FIELDS_QUEUED = 'Wartet auf den Browser – ein anderer Bot-Job läuft gerade (Warteschlange)';
export const LIVE_FIELDS_RUNNING = 'Liest die Merkmale bei Kleinanzeigen … das dauert etwa eine Minute.';
export const LIVE_FIELDS_WAITING = 'Wartet auf deine Anmeldung im Browser-Fenster';

interface LiveCategoryFieldsProps {
  category: string;
  values: AttrValues;
  onChange: (values: AttrValues) => void;
  /** The free key/value editor, for all values before a load and for the values no loaded field covers after it. */
  renderEditor: (entries: AttrValues, onChange: (entries: AttrValues) => void) => ReactNode;
}

function LiveField({ field, value, onStore }: { field: CategoryField; value: string; onStore: (value: string) => void }) {
  if (isEditableField(field)) {
    return (
      <Select
        label={field.label}
        softRequired={field.required}
        options={[{ value: '', label: 'Bitte wählen' }, ...field.options.map((option) => ({ value: option.value, label: option.label }))]}
        value={value}
        onChange={(e) => onStore(e.target.value)}
      />
    );
  }
  return (
    <Input
      label={<>{field.label} <Badge variant="muted">nur Info</Badge></>}
      softRequired={field.required}
      value={value || field.preset}
      disabled
      hint="Wert bitte über eine heruntergeladene Anzeige übernehmen."
    />
  );
}

const STATUS_TEXT = { queued: LIVE_FIELDS_QUEUED, waiting: LIVE_FIELDS_WAITING, starting: LIVE_FIELDS_RUNNING, running: LIVE_FIELDS_RUNNING } as const;

/**
 * Fields of a category the catalog lacks, read live from Kleinanzeigen by the bot's `fields` command (a queued bot job).
 * Choice fields with API values are editable; every other field is shown for information only.
 */
export function LiveCategoryFields({ category, values, onChange, renderEditor }: LiveCategoryFieldsProps) {
  const { entry, loadingStored, phase, error, load } = useCategoryFields(category);
  const busy = phase === 'starting' || phase === 'queued' || phase === 'running' || phase === 'waiting';

  // An empty choice removes the key: the bot skips a missing attribute but fails on ''.
  const store = (attribute: string, value: string) => {
    const next = { ...values };
    if (value) next[attribute] = value;
    else delete next[attribute];
    onChange(next);
  };

  const status = busy && (
    <div className={styles.liveHint} role="status">
      <Spinner size="sm" />
      {STATUS_TEXT[phase as keyof typeof STATUS_TEXT]}
    </div>
  );
  const failure = phase === 'error' && (
    <Notice
      tone="danger"
      compact
      role="alert"
      title="Merkmale konnten nicht gelesen werden"
      actions={<Button variant="secondary" size="sm" onClick={load}>Erneut versuchen</Button>}
    >
      {error}
    </Notice>
  );

  // One stack with the field gap: no notice, status line or hint sits directly on the field below it.
  if (!entry) {
    return (
      <div className={styles.liveFields}>
        {phase === 'idle' && !loadingStored && (
          <Notice
            tone="info"
            compact
            title="Diese Kategorie fehlt im Katalog"
            actions={<Button variant="secondary" size="sm" onClick={load}>Merkmale von Kleinanzeigen laden</Button>}
          >
            Die Merkmale lassen sich direkt bei Kleinanzeigen auslesen. Das dauert etwa eine Minute.
          </Notice>
        )}
        {status}
        {failure}
        {renderEditor(values, onChange)}
      </div>
    );
  }

  // Stored values no loaded field covers stay visible and removable in the free editor.
  const covered = new Set(entry.fields.map((field) => field.attribute));
  const own = Object.fromEntries(Object.entries(values).filter(([key]) => covered.has(key)));
  const extra = Object.fromEntries(Object.entries(values).filter(([key]) => !covered.has(key)));

  return (
    <div className={styles.liveFields}>
      <div>
        <label className="formLabel">Merkmale von Kleinanzeigen</label>
        {entry.fields.length === 0
          ? <p className={styles.liveHint}>Kleinanzeigen nennt für diese Kategorie keine Merkmale.</p>
          : (
            <div className={styles.attrGrid}>
              {entry.fields.map((field) => (
                <LiveField key={field.key} field={field} value={values[field.attribute] ?? ''} onStore={(value) => store(field.attribute, value)} />
              ))}
            </div>
          )}
        <p className={styles.liveHint}>
          Geladen am {formatDayMonth(entry.fetched_at)} · <LinkButton onClick={load} disabled={busy}>Neu laden</LinkButton>
        </p>
      </div>
      {status}
      {failure}
      {renderEditor(extra, (next) => onChange({ ...own, ...next }))}
    </div>
  );
}
