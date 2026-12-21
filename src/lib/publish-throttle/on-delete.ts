import { buildAdList } from '@/lib/ads/ad-list';
import { readQueue, removeFromQueue } from './store';

/** Drops the queued republications of ads whose online copy is being deleted: every ad with an id for `all`, else the listed ids. */
export async function dropQueuedOnlineAds(workspace: string, ads: string): Promise<void> {
  if (readQueue(workspace).entries.length === 0) return;
  const ids = ads === 'all' ? null : new Set(ads.split(',').map(Number));
  const files = buildAdList(workspace, { migrate: false }).ads
    .filter(({ item }) => item.id != null && (ids === null || ids.has(Number(item.id))))
    .map(({ item }) => item.file);
  await removeFromQueue(workspace, files);
}
