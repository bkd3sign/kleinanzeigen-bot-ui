'use client';

import { useFormContext } from 'react-hook-form';
import { Input, Section, FieldHint } from '@/components/ui';
import { PlzLocationPicker } from '@/components/shared/PlzLocationPicker';
import { LockedBadge } from './InfoTip';
import type { AdCreateInput } from '@/validation/schemas';
import { useCategoryRules } from '@/hooks/useCategoryRules';
import styles from './AdForm.module.scss';
import rows from '@/styles/fieldRows.module.scss';

interface LocationContactSectionProps {
  defaultCollapsed?: boolean;
  locked?: boolean;
  /** The offline form: the place is typed, the PLZ lookup needs the server and runs when the draft is adopted. */
  offline?: boolean;
}

/** „Standort & Kontakt“ card: location of the ad plus the contact shown in it. */
export function LocationContactSection({ defaultCollapsed = false, locked = false, offline = false }: LocationContactSectionProps) {
  const { register, watch, setValue, formState: { errors } } = useFormContext<AdCreateInput>();
  const addressRequired = !!useCategoryRules(watch('category') ?? '')?.eligibleForRealEstateAddress;

  return (
    <Section
      variant="form"
      title="Standort & Kontakt"
      desc="Postleitzahl, Ort und Kontaktdaten der Anzeige."
      icon="location"
      meta={[watch('contact_zipcode'), watch('contact_location')].filter(Boolean).join(' ')}
      defaultCollapsed={defaultCollapsed}
      trailExtra={locked ? <LockedBadge /> : undefined}
    >
      <div className={`${rows.pairNarrowFirst} ${styles.rowTight}`}>
        <PlzLocationPicker
          zipValue={watch('contact_zipcode') ?? ''}
          locationValue={watch('contact_location') ?? ''}
          onZipChange={(v) => setValue('contact_zipcode', v, { shouldValidate: true })}
          onLocationChange={(v) => setValue('contact_location', v, { shouldValidate: true })}
          disabled={locked}
          lookup={!offline}
          zipError={errors.contact_zipcode?.message}
          locationError={errors.contact_location?.message}
        />
      </div>

      <Input
        label="Straße/Nr."
        placeholder={addressRequired ? 'z.B. Hauptstraße 1' : 'Optional'}
        // No native `required`: its browser bubble would block saving inside the collapsed section; the form's own error expands it.
        error={errors.contact_street?.message}
        disabled={locked}
        {...register('contact_street')}
      />

      <FieldHint className={styles.hugField}>
        Tipp: Standardmäßig zeigen wir nur die Postleitzahl und den Ort an.
      </FieldHint>

      <div className={rows.pair}>
        <Input
          label="Name"
          placeholder="Dein Name"
          disabled={locked}
          required
          {...register('contact_name')}
        />

        <Input
          label="Telefon"
          placeholder="Optional"
          disabled={locked}
          {...register('contact_phone')}
        />
      </div>

      <FieldHint className={styles.hugField}>
        Hinweis: Telefonnummern werden von Kleinanzeigen für private Konten nicht mehr unterstützt.
      </FieldHint>
    </Section>
  );
}
