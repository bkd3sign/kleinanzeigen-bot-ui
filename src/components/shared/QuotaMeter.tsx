import type { ReactElement } from 'react';
import { ProgressBar, type ProgressTone } from '@/components/ui';
import { quotaPercent, type QuotaStage } from '@/lib/ads/quota-view';

const TONE: Record<QuotaStage, ProgressTone> = {
  ok: 'green',
  hint: 'yellow',
  warn: 'orange',
  full: 'red',
};

/** Bar of the free-ads quota (green / yellow / orange / red by stage): the dashboard card and the ad form share it. */
export function QuotaMeter({ used, limit, stage, label }: { used: number; limit: number; stage: QuotaStage; label: string }): ReactElement {
  return (
    <ProgressBar
      size="sm"
      tone={TONE[stage]}
      percent={quotaPercent(used, limit)}
      meter={{ label: `${label}: ${used} von ${limit} neuen Anzeigen in 30 Tagen`, now: Math.min(used, limit), max: limit }}
    />
  );
}
