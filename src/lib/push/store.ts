import path from 'path';
import { dataset } from '@/lib/store/dataset';
import { allWorkspaces } from './workspaces';
import type { BadgeSources, PushSubscriptionRecord, PushType, QuietHours, QuotaWarn } from './types';

// Subscriptions live in the dataset `push-subscriptions`. Every change is an update under the file lock
// (read fresh, change, write), so two overlapping requests never overwrite each other.

const subscriptions = (ws: string) => dataset<PushSubscriptionRecord[]>('push-subscriptions', ws);

/** The workspace's subscriptions as a copy (callers may change the records). */
export function readSubscriptions(ws: string): PushSubscriptionRecord[] {
  return structuredClone(subscriptions(ws).read() ?? []);
}

export async function upsertSubscription(ws: string, rec: PushSubscriptionRecord): Promise<void> {
  await subscriptions(ws).update((cur) => [...(cur ?? []).filter((r) => r.endpoint !== rec.endpoint), rec]);
}

export async function removeSubscription(ws: string, endpoint: string): Promise<boolean> {
  if (!readSubscriptions(ws).some((r) => r.endpoint === endpoint)) return false;
  let removed = false;
  await subscriptions(ws).update((cur) => {
    const all = cur ?? [];
    const kept = all.filter((r) => r.endpoint !== endpoint);
    removed = kept.length !== all.length;
    return kept;
  });
  return removed;
}

/** Lost-phone protection: every device of the workspace stops getting notifications. */
export async function removeAllSubscriptions(ws: string): Promise<number> {
  if (readSubscriptions(ws).length === 0) return 0;
  let count = 0;
  await subscriptions(ws).update((cur) => {
    count = cur?.length ?? 0;
    return [];
  });
  return count;
}

export interface SubscriptionPatch {
  prefs?: Partial<Record<PushType, boolean>>;
  quiet?: QuietHours;
  badge?: BadgeSources;
  quota_warn?: QuotaWarn;
}

export async function updateSubscription(ws: string, endpoint: string, patch: SubscriptionPatch): Promise<PushSubscriptionRecord | null> {
  if (!readSubscriptions(ws).some((r) => r.endpoint === endpoint)) return null;
  let updated: PushSubscriptionRecord | null = null;
  await subscriptions(ws).update((cur) => {
    const records = structuredClone(cur ?? []);
    const rec = records.find((r) => r.endpoint === endpoint);
    if (!rec) return records;
    if (patch.prefs) rec.prefs = { ...rec.prefs, ...patch.prefs };
    if (patch.quiet) rec.quiet = patch.quiet;
    if (patch.badge) rec.badge = patch.badge;
    if (patch.quota_warn !== undefined) rec.quota_warn = patch.quota_warn;
    updated = rec;
    return records;
  });
  return updated;
}

export function updatePrefs(ws: string, endpoint: string, prefs: Partial<Record<PushType, boolean>>): Promise<PushSubscriptionRecord | null> {
  return updateSubscription(ws, endpoint, { prefs });
}

/** A device belongs to one user at a time: subscribing under a new login drops it from every other workspace. */
export async function removeEndpointFromOtherWorkspaces(endpoint: string, keepWs: string): Promise<void> {
  const keep = path.resolve(keepWs);
  for (const ws of allWorkspaces()) {
    if (ws !== keep) await removeSubscription(ws, endpoint);
  }
}
