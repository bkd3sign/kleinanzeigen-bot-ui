'use client';

import type { ReactElement } from 'react';
import { useForm, FormProvider } from 'react-hook-form';
import { Badge, Button, Chip, ChipRow, FieldHint, Input, Segmented, SegmentButton, SectionHeading, Select, Textarea, UiIcon } from '@/components/ui';
import { CategoryPicker } from '@/components/ads/CategoryPicker/CategoryPicker';
import { CategoryAttributesPicker } from '@/components/ads/AdForm/CategoryAttributesPicker';
import { DraftShippingFields } from '@/components/ads/DraftShippingFields';
import { PRICE_TYPE_OPTIONS } from '@/components/ads/AdForm/DetailsSection';
import { shippingTypeOptions } from '@/lib/ads/category-rules';
import { priceHintLine } from '@/lib/ads/price-hint-line';
import styles from './AiDraftCard.module.scss';

export interface DraftAd {
  title?: string;
  description?: string;
  price?: number;
  price_type?: string;
  category?: string;
  type?: string;
  shipping_type?: string;
  shipping_options?: string[];
  special_attributes?: Record<string, string>;
  price_hint?: { market_low?: number | null; market_high?: number | null; condition_note?: string };
  [key: string]: unknown;
}

const TITLE_MAX = 65;
const DESCRIPTION_MAX = 4000;
const TEXT_MIN = 10;

/** Wishes the KI understands well, one tap puts them into the input field. */
const REFINE_SUGGESTIONS = ['Preis um 10 % senken', 'Beschreibung kürzer', 'Lockerer formulieren', 'Versand anbieten'];

export function formatDraftPrice(ad: DraftAd): string {
  if (ad.price_type === 'GIVE_AWAY') return 'Zu verschenken';
  if (ad.price == null) return 'Ohne Preis';
  return `${ad.price} €${ad.price_type === 'NEGOTIABLE' ? ' VB' : ''}`;
}

interface AiDraftCardProps {
  ad: DraftAd;
  version: number;
  /** Photos sent so far: the first is the cover. */
  images: string[];
  onChange: (patch: Partial<DraftAd>) => void;
  onPreview: (src: string) => void;
  onAddPhotos: () => void;
  onSuggestion: (text: string) => void;
  onSave: () => void;
  saving: boolean;
  onOpenInForm: () => void;
  onDiscard: () => void;
}

/**
 * The KI's current ad as a draft card with the editor's fields, labels and order (Basisdaten & Fotos, Preis &
 * Konditionen, Versand & Logistik), so „Im Formular bearbeiten“ continues in the same layout.
 */
export function AiDraftCard({
  ad, version, images, onChange, onPreview, onAddPhotos, onSuggestion, onSave, saving, onOpenInForm, onDiscard,
}: AiDraftCardProps): ReactElement {
  const title = String(ad.title ?? '');
  const description = String(ad.description ?? '');
  const priceType = ad.price_type ?? 'FIXED';
  const giveAway = priceType === 'GIVE_AWAY';
  const priceNote = priceHintLine(ad.price_hint);
  // The editor's attribute picker reads the form context (submit count for its required marks)
  const form = useForm();

  return (
    <div className={styles.wrap}>
      <article className={styles.card} aria-label="Inserat-Entwurf">
        <header className={styles.head}>
          <span className={styles.dot} aria-hidden="true" />
          <span className={styles.headLabel}>Inserat-Entwurf</span>
          <span className={styles.headSub}>· Automatisch vorbereitet</span>
          <span className={styles.footGap} />
          <Badge variant="muted">Version {version}</Badge>
        </header>

        <section className={styles.section}>
          <SectionHeading title="Basisdaten & Fotos" desc="Titel, Kategorie, Zustand, Bilder und Beschreibung." />

          <div>
            <span className={styles.fieldLabel}>Angebot / Gesuch</span>
            <Segmented label="Angebot / Gesuch">
              <SegmentButton active={(ad.type ?? 'OFFER') === 'OFFER'} onClick={() => onChange({ type: 'OFFER' })}>Ich biete</SegmentButton>
              <SegmentButton active={ad.type === 'WANTED'} onClick={() => onChange({ type: 'WANTED' })}>Ich suche</SegmentButton>
            </Segmented>
          </div>

          <Input
            label="Titel"
            placeholder="Was bietest du an?"
            required
            value={title}
            maxLength={TITLE_MAX}
            count={{ value: title.length, max: TITLE_MAX, min: TEXT_MIN }}
            onChange={(e) => onChange({ title: e.target.value })}
          />

          <CategoryPicker value={ad.category ?? ''} onChange={(category) => onChange({ category })} label="Kategorie" />

          {ad.category && (
            <FormProvider {...form}>
              <CategoryAttributesPicker
                category={ad.category}
                values={ad.special_attributes ?? {}}
                onChange={(special_attributes) => onChange({ special_attributes })}
              />
            </FormProvider>
          )}

          <div>
            <span className={styles.fieldLabel}>Fotos</span>
            <div className={styles.gallery}>
              {images.map((src, i) => (
                <Button key={src} variant="bare" className={`${styles.photo} ${i === 0 ? styles.photoCover : ''}`} onClick={() => onPreview(src)} aria-label={`Foto ${i + 1} ansehen`}>
                  <img src={src} alt="" draggable={false} />
                  {i === 0 && <span className={styles.coverTag}>Titelbild</span>}
                </Button>
              ))}
              <Button variant="bare" className={styles.addPhoto} onClick={onAddPhotos}>
                <UiIcon name="plus" size="md" />
                Foto
              </Button>
            </div>
          </div>

          <Textarea
            label="Beschreibung"
            placeholder="Beschreibe dein Angebot so detailliert wie möglich..."
            required
            rows={10}
            value={description}
            maxLength={DESCRIPTION_MAX}
            count={{ value: description.length, max: DESCRIPTION_MAX, min: TEXT_MIN }}
            onChange={(e) => onChange({ description: e.target.value })}
          />
        </section>

        <section className={styles.section}>
          <SectionHeading title="Preis & Konditionen" desc="Preis und Preistyp." />
          <div className={styles.grid}>
            <Input
              label="Preis"
              type="number"
              min={0}
              step={1}
              placeholder={giveAway ? '0' : 'z.B. 45'}
              required={!giveAway}
              disabled={giveAway}
              value={giveAway ? '0' : ad.price == null ? '' : String(ad.price)}
              onChange={(e) => onChange({ price: e.target.value === '' ? undefined : Number(e.target.value) })}
            />
            <Select
              label="Preistyp"
              options={PRICE_TYPE_OPTIONS}
              value={priceType}
              onChange={(e) => onChange(e.target.value === 'GIVE_AWAY' ? { price_type: 'GIVE_AWAY', price: 0 } : { price_type: e.target.value })}
            />
          </div>
          {priceNote && <FieldHint>{priceNote}</FieldHint>}
        </section>

        <section className={styles.section}>
          <SectionHeading title="Versand & Logistik" desc="Versandart, Paketgröße und Versanddienstleister." />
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
        </section>

        <footer className={styles.foot}>
          <Button variant="ghost" size="sm" onClick={onDiscard} disabled={saving}>Verwerfen</Button>
          <span className={styles.footGap} />
          <Button variant="secondary" size="sm" onClick={onOpenInForm} disabled={saving}>Im Formular bearbeiten</Button>
          <Button variant="primary" size="sm" onClick={onSave} loading={saving} disabled={saving}>
            {saving ? 'Wird gespeichert…' : 'Entwurf speichern'}
          </Button>
        </footer>
      </article>
      <span className={styles.meta}>KI · Version {version} bereit zum Speichern</span>

      <div className={styles.suggestions}>
        <span className={styles.suggestionsLabel}>
          <UiIcon name="sparkle" size="xs-minus" />
          Verbessern:
        </span>
        <ChipRow>
          {REFINE_SUGGESTIONS.map((text) => (
            <Chip key={text} onClick={() => onSuggestion(text)}>{text}</Chip>
          ))}
        </ChipRow>
      </div>
    </div>
  );
}

/** An earlier version of the draft, folded to one line once the KI answered a newer one. */
export function AiDraftVersionLine({ ad, version }: { ad: DraftAd; version: number }): ReactElement {
  return (
    <div className={styles.versionLine}>
      <span className={styles.versionTag}>Version {version}</span>
      <span className={styles.versionTitle}>{String(ad.title ?? 'Ohne Titel')}</span>
      <span className={styles.versionPrice}>{formatDraftPrice(ad)}</span>
    </div>
  );
}
