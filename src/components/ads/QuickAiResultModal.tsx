'use client';

import { useState, type ReactElement, type ReactNode } from 'react';
import { Button, FieldHint, Input, Modal, ModalStack, Select, Textarea, UiIcon } from '@/components/ui';
import { CategoryPicker } from '@/components/ads/CategoryPicker/CategoryPicker';
import { DraftShippingFields } from '@/components/ads/DraftShippingFields';
import { PRICE_TYPE_OPTIONS } from '@/components/ads/AdForm/DetailsSection';
import { shippingTypeOptions } from '@/lib/ads/category-rules';
import styles from './QuickAiCreate.module.scss';

export interface QuickAd {
  title?: string;
  description?: string;
  price?: number | null;
  price_type?: string;
  category?: string;
  type?: string;
  shipping_type?: string;
  shipping_options?: string[];
  [key: string]: unknown;
}

const TITLE_MAX = 65;
const DESCRIPTION_MAX = 4000;
const TEXT_MIN = 10;

interface QuickAiResultModalProps {
  ad: QuickAd;
  onChange: (patch: Partial<QuickAd>) => void;
  /** Muted line under the price (market range, condition note). */
  priceNote?: string;
  /** Hint under the category after a category change removed attributes the new one lacks. */
  droppedNote?: string;
  /** Attribute chips of the generated ad (the full attribute fields live in the form). */
  chips: ReactNode;
  /** Sends a change request to the KI; resolves true when the ad was updated. */
  onRefine: (change: string) => Promise<boolean>;
  refining: boolean;
  onSave: () => void;
  saving: boolean;
  onOpenInForm: () => void;
  onDiscard: () => void;
}

/**
 * Quick view of the generated ad from „Mit KI erstellen“: the form's main fields with the form's labels and order
 * (Titel, Kategorie, Preis, Preistyp, Versandart, Beschreibung), a wish to refine, then save or open the full form.
 */
export function QuickAiResultModal({
  ad, onChange, priceNote, droppedNote, chips, onRefine, refining, onSave, saving, onOpenInForm, onDiscard,
}: QuickAiResultModalProps): ReactElement {
  const [change, setChange] = useState('');
  const busy = refining || saving;
  const title = String(ad.title ?? '');
  const description = String(ad.description ?? '');
  const priceType = ad.price_type ?? 'FIXED';
  const giveAway = priceType === 'GIVE_AWAY';

  const refine = async (): Promise<void> => {
    if (!change.trim() || busy) return;
    if (await onRefine(change)) setChange('');
  };

  return (
    <Modal
      open
      onClose={onDiscard}
      title="KI-Vorschlag"
      description="Die wichtigsten Felder; alle weiteren im Formular."
      icon={<UiIcon name="sparkle" size="lg" />}
      wide
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onDiscard} disabled={busy}>Verwerfen</Button>
          <Button variant="secondary" size="sm" onClick={onOpenInForm} disabled={busy}>Im Formular bearbeiten</Button>
          <Button variant="primary" size="sm" onClick={onSave} loading={saving} disabled={busy}>
            {saving ? 'Wird gespeichert…' : 'Entwurf speichern'}
          </Button>
        </>
      }
    >
      <ModalStack>
        <Input
          label="Titel"
          placeholder="Was bietest du an?"
          required
          value={title}
          maxLength={TITLE_MAX}
          count={{ value: title.length, max: TITLE_MAX, min: TEXT_MIN }}
          onChange={(e) => onChange({ title: e.target.value })}
        />

        <div>
          <CategoryPicker value={ad.category ?? ''} onChange={(category) => onChange({ category })} label="Kategorie" />
          {chips}
          {droppedNote && <FieldHint>{droppedNote}</FieldHint>}
        </div>

        <div>
          <div className={styles.priceRow}>
            <Input
              label="Preis"
              type="number"
              min={0}
              step={1}
              placeholder={giveAway ? '0' : 'z.B. 45'}
              required={!giveAway}
              disabled={giveAway}
              value={giveAway ? '0' : ad.price == null ? '' : String(ad.price)}
              onChange={(e) => onChange({ price: e.target.value === '' ? null : Number(e.target.value) })}
            />
            <Select
              label="Preistyp"
              options={PRICE_TYPE_OPTIONS}
              value={priceType}
              onChange={(e) => onChange(e.target.value === 'GIVE_AWAY' ? { price_type: 'GIVE_AWAY', price: 0 } : { price_type: e.target.value })}
            />
          </div>
          {priceNote && <FieldHint>{priceNote}</FieldHint>}
        </div>

        <Select
          label="Versandart"
          required
          options={shippingTypeOptions(ad.shipping_type)}
          value={ad.shipping_type ?? ''}
          onChange={(e) => onChange({ shipping_type: e.target.value })}
        />

        <DraftShippingFields
          type={ad.type}
          shippingType={ad.shipping_type}
          options={ad.shipping_options ?? []}
          onChange={(shipping_options) => onChange({ shipping_options })}
        />

        <Textarea
          label="Beschreibung"
          placeholder="Beschreibe dein Angebot so detailliert wie möglich..."
          required
          rows={6}
          value={description}
          maxLength={DESCRIPTION_MAX}
          count={{ value: description.length, max: DESCRIPTION_MAX, min: TEXT_MIN }}
          onChange={(e) => onChange({ description: e.target.value })}
        />

        {/* KI refinement: its own block under the fields, set off by a hairline */}
        <div className={styles.refineBlock}>
          <span className={styles.refineLabel}>
            <UiIcon name="sparkle" size="xs-minus" />
            Mit KI nachbessern
          </span>
          <div className={styles.refineRow}>
            <div className={styles.refineField}>
              <Input
                aria-label="Nachbessern"
                placeholder="z. B. „Preis auf 350 € senken“"
                value={change}
                maxLength={500}
                onChange={(e) => setChange(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void refine(); } }}
                disabled={busy}
              />
            </div>
            <Button variant="secondary" onClick={() => void refine()} loading={refining} disabled={busy || !change.trim()}>
              {refining ? 'Wird verbessert…' : 'Verbessern'}
            </Button>
          </div>
        </div>
      </ModalStack>
    </Modal>
  );
}
