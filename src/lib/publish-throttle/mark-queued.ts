import type { ListedAd } from '@/lib/ads/ad-list';
import { toNFC } from '@/lib/images/normalize';
import { previewQueue } from './preview';
import { readQueue } from './store';

/**
 * Marks the listed ads that wait in the publish queue (`queued`, plus the planned start of their batch when there is one).
 * Files of a batch that already runs are not waiting and stay unmarked. Without queued files nothing is computed.
 */
export function markQueued(ws: string, listed: ListedAd[]): void {
  if (readQueue(ws).entries.length === 0) return;
  const waiting = new Map(previewQueue(ws, new Date(), listed).entries.map((e) => [toNFC(e.file), e.startAt]));
  for (const { item } of listed) {
    if (!waiting.has(item.file)) continue;
    item.queued = true;
    const start = waiting.get(item.file);
    if (start) item.queued_start_at = start;
  }
}
