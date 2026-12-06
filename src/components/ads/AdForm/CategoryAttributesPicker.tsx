'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useFormContext } from 'react-hook-form';
import { ComboSelect, Toggle, Input, Button, UiIcon } from '@/components/ui';
import { InfoTip } from './InfoTip';
import type { AdCreateInput } from '@/validation/schemas';
import { resolveAttributes, groupAttributes, pruneInvalidDependents, visibleAttributes, sanitizeNumberInput, storedNumberText, shortKey, attrBase, setAttrValue, withStoredValue, optionMatches, fieldUnit, INPUT_COMBOBOX_KEYS, type ResolvedAttribute } from '@/lib/ads/category-attributes';
import { hardError, softHint, storedNumberValue, REQUIRED_MESSAGE } from '@/lib/ads/attribute-checks';
import { loadCatalog } from '@/lib/ads/category-attributes-client';
import { pinnedAttributes } from '@/lib/ads/attribute-answers';
import type { Catalog } from '@/types/catalog';
import { catalogIssues, attributeNotices } from '@/lib/ads/catalog-check';
import { CatalogNotice } from './CatalogNotice';
import { LiveCategoryFields } from './LiveCategoryFields';
import { useBotCommands } from '@/hooks/useBotCommands';
import { isValidCategoryArg } from '@/lib/bot/category-arg';
import styles from './AdForm.module.scss';

type AttrValues = Record<string, string>;

// -- CategoryAttributesPicker --

interface CategoryAttributesPickerProps {
  category: string;
  values: AttrValues;
  onChange: (values: AttrValues) => void;
  notRecognized?: string[];
  /** Rejections of Kleinanzeigen per field (attribute base name); each is shown as that field's error. */
  rejections?: { attribute: string; message: string }[];
  /** Templates are incomplete by design: empty required fields are not marked. */
  skipRequired?: boolean;
  /** An existing ad: empty required fields are marked at once, not only after a save attempt (nothing is changed). */
  markRequired?: boolean;
}

const NOT_RECOGNIZED = 'Nicht erkannt – bitte ausfüllen';

function isEmpty(val: string | undefined): boolean {
  return val === undefined || val === null || val === '';
}

interface NumberFieldProps {
  attr: ResolvedAttribute;
  stored: string;
  onStore: (value: string) => void;
  error?: string;
  hint?: string;
}

// Shows what the user types (German "1.200,5"); the normalized value is stored, or the typed text itself
// while it is not a valid number, so the form refuses to save it. An outside change of the stored value
// (other category, reset) replaces the typed text. Implausible values get a warning but save.
function NumberField({ attr, stored, onStore, error, hint }: NumberFieldProps) {
  const [text, setText] = useState(storedNumberText(stored));

  useEffect(() => {
    setText((t) => (storedNumberValue(attr, t) === stored ? t : storedNumberText(stored)));
  }, [stored, attr]);

  const typedError = text.trim() !== '' ? hardError(attr, text) : null;

  return (
    <Input
      label={attr.label}
      softRequired={attr.required}
      type="text"
      inputMode={attr.numberKind === 'int' ? 'numeric' : 'decimal'}
      suffix={fieldUnit(attr.unit, attr.label)}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onStore(storedNumberValue(attr, e.target.value));
      }}
      onBlur={() => { if (!typedError) setText(storedNumberText(stored)); }}
      error={typedError ?? error}
      warning={softHint(attr, text) ?? undefined}
      hint={hint}
    />
  );
}

export function CategoryAttributesPicker({ category, values, onChange, notRecognized = [], rejections = [], skipRequired = false, markRequired = false }: CategoryAttributesPickerProps) {
  const [data, setData] = useState<Catalog | null>(null);
  const { formState: { submitCount } } = useFormContext<AdCreateInput>();
  const marksRequired = submitCount > 0 || markRequired;
  const { supports } = useBotCommands();

  useEffect(() => {
    loadCatalog().then(setData).catch(() => {});
  }, []);

  const attrs = useMemo(() => {
    if (!data || !category) return [];
    const entry = data.categories[category];
    if (!entry) return [];
    return resolveAttributes(entry, data.shared_attributes, category);
  }, [data, category]);

  // Always store with short key so saved YAML and loaded YAML use the same format; an empty
  // choice removes the key (the bot skips a missing attribute but fails on ''). Changing a parent
  // clears its children that no longer fit; other old values stay as they are.
  const handleChange = useCallback((key: string, val: string | number | boolean) => {
    onChange(pruneInvalidDependents(setAttrValue(values, key, String(val)), attrs, key));
  }, [values, attrs, onChange]);

  // Look up value by full key or short key (handles both newly set and YAML-loaded values)
  const getVal = useCallback((key: string) => {
    return values[key] ?? values[shortKey(key)];
  }, [values]);

  // Dependent fields follow their parent value; a hidden required field must not block saving.
  const shownAttrs = useMemo(() => visibleAttributes(attrs, values), [attrs, values]);
  const pinned = useMemo(() => pinnedAttributes(attrs), [attrs]);
  const sections = useMemo(() => groupAttributes(shownAttrs), [shownAttrs]);

  // Attributes and values the catalog no longer has are only announced: opening an ad never changes it. The
  // form drops gone attributes when the user saves (AdForm), so the notice says so.
  const notices = useMemo(
    () => (data && category ? attributeNotices(catalogIssues({ category, special_attributes: values }, data, { template: true })) : { gone: [], values: {} }),
    [data, category, values],
  );

  // A known category without attributes has nothing to fill: only the notice for stored values (a save drops them).
  // A category the catalog does not know gets the live loader (when the bot has `fields` and the category is one bot argument)
  // next to the free key/value editor.
  if (data && category && data.categories[category] && attrs.length === 0) return <CatalogNotice lines={notices.gone} />;
  if (data && category && !data.categories[category] && supports('fields') && isValidCategoryArg(category)) {
    // Keyed by category: a run started for the previous category does not show up as loading for the new one.
    return <LiveCategoryFields key={category} category={category} values={values} onChange={onChange} renderEditor={(entries, change) => <KvEditor entries={entries} onChange={change} />} />;
  }
  if (!data || attrs.length === 0) {
    return <KvEditor entries={values} onChange={onChange} />;
  }

  const renderField = (attr: ResolvedAttribute) => {
    const current = getVal(attr.key) as string | undefined;
    const isMissing = (value: string | undefined) => !skipRequired && attr.required && marksRequired && isEmpty(value) && !(shortKey(attr.key) in pinned);
    const missing = isMissing(current);
    const rejectionAt = (key: string) => rejections.find((r) => r.attribute === attrBase(key))?.message;
    const rejected = rejectionAt(attr.key);
    const unrecognized = (key?: string) => !!key && notRecognized.includes(shortKey(key)) && isEmpty(getVal(key));
    // Fixed by the category: always shown as its single option, read-only, also when nothing is stored (a save writes
    // it, see withPinnedAttributes). A different stored value (older ad) stays editable.
    const pinnedValue = pinned[shortKey(attr.key)];
    const effective = isEmpty(current) && pinnedValue !== undefined ? pinnedValue : current;
    const isPinned = effective !== undefined && pinnedValue !== undefined && !!attr.options && optionMatches(attr.key, attr.options, effective);
    if (attr.type === 'select' && attr.options) {
      // Text-search combobox fields (brand_s, marke_s) store display text in YAML.
      // Use o.text as option value so the stored value matches the select option.
      const useDisplayText = INPUT_COMBOBOX_KEYS.has(shortKey(attr.key));
      // A stored value that names an option (a brand stored as its option value) shows as that option; only a value
      // matching none is "nicht mehr angeboten".
      const matched = effective === undefined ? undefined : attr.options.find((o) => optionMatches(attr.key, [o], effective));
      const shown = matched ? (useDisplayText ? matched.text : matched.value) : effective;
      return (
        <ComboSelect
          key={attr.key}
          label={attr.label}
          softRequired={attr.required}
          options={withStoredValue([
            { value: '', label: attr.required ? 'Bitte wählen' : 'Keine Angabe' },
            ...attr.options.map((o) => ({ value: useDisplayText ? o.text : o.value, label: o.text })),
          ], shown)}
          value={String(shown ?? '')}
          disabled={isPinned}
          onChange={(e) => handleChange(attr.key, e.target.value)}
          hint={isPinned ? undefined : unrecognized(attr.key) ? NOT_RECOGNIZED : notices.values[shortKey(attr.key)]}
          error={rejected ?? (missing ? REQUIRED_MESSAGE : undefined)}
        />
      );
    }
    if (attr.type === 'month-year') {
      const yearCurrent = getVal(attr.yearKey!) as string | undefined;
      return (
        <div key={attr.key} className={styles.attrFullRow}>
          <label className="formLabel">
            {attr.label}{attr.required && <span className={styles.attrRequiredStar}>*</span>}
          </label>
          <div className={styles.row}>
            <ComboSelect
              label="Monat"
              softRequired={attr.required}
              options={withStoredValue([
                { value: '', label: attr.required ? 'Bitte wählen' : 'Keine Angabe' },
                ...(attr.options ?? []).map((o) => ({ value: o.value, label: o.text })),
              ], current)}
              value={String(current ?? '')}
              onChange={(e) => handleChange(attr.key, e.target.value)}
              error={rejected ?? (missing ? REQUIRED_MESSAGE : undefined)}
              hint={unrecognized(attr.key) ? NOT_RECOGNIZED : notices.values[shortKey(attr.key)]}
            />
            {attr.yearOptions?.length ? (
              <ComboSelect
                label="Jahr"
                softRequired={attr.required}
                options={withStoredValue([
                  { value: '', label: attr.required ? 'Bitte wählen' : 'Keine Angabe' },
                  ...attr.yearOptions.map((o) => ({ value: o.value, label: o.text })),
                ], yearCurrent)}
                value={String(yearCurrent ?? '')}
                onChange={(e) => handleChange(attr.yearKey!, e.target.value)}
                error={rejectionAt(attr.yearKey!) ?? (isMissing(yearCurrent) ? REQUIRED_MESSAGE : undefined)}
                hint={unrecognized(attr.yearKey) ? NOT_RECOGNIZED : notices.values[shortKey(attr.yearKey!)]}
              />
            ) : (
              <Input
                label="Jahr"
                softRequired={attr.required}
                type="text"
                inputMode="numeric"
                maxLength={4}
                value={String(yearCurrent ?? '')}
                onChange={(e) => handleChange(attr.yearKey!, sanitizeNumberInput(e.target.value, 'int'))}
                error={rejectionAt(attr.yearKey!) ?? (isMissing(yearCurrent) ? REQUIRED_MESSAGE : undefined)}
                hint={unrecognized(attr.yearKey) ? NOT_RECOGNIZED : undefined}
              />
            )}
          </div>
        </div>
      );
    }
    return (
      <NumberField
        key={attr.key}
        attr={attr}
        stored={String(current ?? '')}
        onStore={(v) => handleChange(attr.key, v)}
        error={rejected ?? (missing ? REQUIRED_MESSAGE : undefined)}
        hint={unrecognized(attr.key) ? NOT_RECOGNIZED : undefined}
      />
    );
  };

  return (
    <div>
      <label className="formLabel">
        Merkmale <InfoTip text="Kategorie-spezifische Attribute für die Anzeige auf Kleinanzeigen" />
      </label>
      <CatalogNotice lines={notices.gone} />
      {sections.map((section) => {
        const fields = section.attrs.filter((a) => a.type !== 'boolean');
        const bools = section.attrs.filter((a) => a.type === 'boolean');
        return (
          <div key={section.group ?? ''} className={styles.attrSection}>
            {section.group && <h4 className={styles.attrSectionTitle}>{section.group}</h4>}
            {fields.length > 0 && <div className={styles.attrGrid}>{fields.map(renderField)}</div>}
            {bools.length > 0 && (
              <div className={styles.attrBoolSection}>
                {!section.group && <label className="formLabel">Ausstattung</label>}
                <div className={styles.attrBoolGrid}>
                  {bools.map((attr) => (
                    <Toggle
                      key={attr.key}
                      label={attr.label}
                      checked={getVal(attr.key) === 'true'}
                      onChange={(val) => handleChange(attr.key, val)}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// -- KvEditor fallback for categories without defined attributes --

interface KvEditorProps {
  entries: AttrValues;
  onChange: (entries: AttrValues) => void;
}

function KvEditor({ entries, onChange }: KvEditorProps) {
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');

  const handleAdd = useCallback(() => {
    const key = newKey.trim();
    if (!key) return;
    onChange({ ...entries, [key]: newValue });
    setNewKey('');
    setNewValue('');
  }, [entries, newKey, newValue, onChange]);

  const handleRemove = useCallback((key: string) => {
    const next = { ...entries };
    delete next[key];
    onChange(next);
  }, [entries, onChange]);

  return (
    <div>
      <label className="formLabel">Merkmale <InfoTip text='Key-Value Paare, z.B. "farbe": "schwarz"' /></label>

      <div className={styles.kvRows}>
        {Object.entries(entries).map(([key, value]) => (
          <div key={key} className={styles.kvRow}>
            <Input flush value={key} disabled placeholder="Attribut" aria-label="Attribut" />
            <Input flush value={String(value)} disabled placeholder="Wert" aria-label={`Wert von ${key}`} />
            <Button variant="danger" size="icon" onClick={() => handleRemove(key)} aria-label="Entfernen"><UiIcon name="close" size={16} /></Button>
          </div>
        ))}
        <div className={styles.kvRow}>
          <Input
            flush
            placeholder="Attribut"
            aria-label="Neues Attribut"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAdd(); } }}
          />
          <Input
            flush
            placeholder="Wert"
            aria-label="Neuer Wert"
            value={newValue}
            onChange={(e) => setNewValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); handleAdd(); } }}
          />
          <Button variant="outline" size="icon" disabled aria-hidden="true" tabIndex={-1}><UiIcon name="close" size={16} /></Button>
        </div>
      </div>

      <Button type="button" variant="ghost" size="sm" className={styles.kvAddBtn} onClick={handleAdd}>
        + Hinzufügen
      </Button>
    </div>
  );
}
