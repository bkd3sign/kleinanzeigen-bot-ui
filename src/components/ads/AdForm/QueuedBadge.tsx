'use client';

import { Badge } from '@/components/ui';
import { usePublishQueue } from '@/hooks/usePublishQueue';
import { getStatusVariant, statusBadgeText, waitingHint } from '@/lib/ads/status';

/** Waiting badge of the ad form header: shown while the file is in the own publish queue (drafts included). */
export function QueuedBadge({ file }: { file?: string }) {
  const { data } = usePublishQueue();
  const wanted = file?.normalize('NFC');
  const entry = wanted ? data?.entries?.find((e) => e.file.normalize('NFC') === wanted) : undefined;
  if (!entry) return null;
  const ad = { queued_start_at: entry.start_at };
  return <Badge dot variant={getStatusVariant('Wartet')} title={waitingHint(ad)}>{statusBadgeText(ad, 'Wartet')}</Badge>;
}
