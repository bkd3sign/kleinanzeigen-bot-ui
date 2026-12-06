'use client';

import { useFormContext } from 'react-hook-form';
import { Section, Textarea } from '@/components/ui';
import { InfoTip, LockedBadge, withLocked } from './InfoTip';
import type { AdCreateInput } from '@/validation/schemas';

interface AdvancedSectionProps {
  lockedFields?: string[];
}

export function AdvancedSection({ lockedFields }: AdvancedSectionProps) {
  const { register, watch } = useFormContext<AdCreateInput>();
  const isLocked = (field: string) => lockedFields?.includes(field) ?? false;
  const hasLockedFields = ['description_prefix', 'description_suffix']
    .some((f) => isLocked(f));
  const activeBlocks = [watch('description_prefix'), watch('description_suffix')].filter((v) => v?.trim()).length;

  return (
    <Section
      variant="form"
      title="Prefix & Suffix Automation"
      desc="Text, der automatisch vor oder nach jeder Anzeige eingefügt wird."
      icon="chat"
      meta={activeBlocks > 0 ? `${activeBlocks} ${activeBlocks === 1 ? 'Baustein' : 'Bausteine'} aktiv` : undefined}
      defaultCollapsed={!hasLockedFields}
      trailExtra={hasLockedFields ? <LockedBadge /> : undefined}
    >
      <Textarea
        label={withLocked(<>Beschreibungs-Prefix <InfoTip text="Text, der vor jeder Anzeigenbeschreibung eingefügt wird" /></>, isLocked('description_prefix'))}
        placeholder="Text vor der Beschreibung…"
        rows={3}
        disabled={isLocked('description_prefix')}
        {...register('description_prefix')}
      />
      <Textarea
        label={withLocked(<>Beschreibungs-Suffix <InfoTip text="Text, der nach jeder Anzeigenbeschreibung eingefügt wird" /></>, isLocked('description_suffix'))}
        placeholder="Text nach der Beschreibung…"
        rows={3}
        disabled={isLocked('description_suffix')}
        {...register('description_suffix')}
      />
    </Section>
  );
}
