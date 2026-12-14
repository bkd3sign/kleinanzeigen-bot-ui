import fs from 'fs';
import path from 'path';
import { writePrivateFileSync } from '@/lib/security/private-file';
import { allWorkspaces } from './workspaces';
import type { BadgeSources, PushSubscriptionRecord, PushType, QuietHours, QuotaWarn } from './types';

// Every mutating function here is fully synchronous (read → change → write, no await in between):
// two concurrent requests in the single Node process cannot overwrite each other.

const SUBSCRIPTIONS_FILE = '.push-subscriptions.json';

/**
 * Write a private (0600) file via tmp + rename: a crash mid-write leaves the old file intact
 * instead of half a JSON. The tmp name is fixed, so a leftover is overwritten by the next write.
 */
export function atomicWritePrivate(filePath: string, data: string): void {
  const tmp = `${filePath}.tmp`;
  try {
    writePrivateFileSync(tmp, data);
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // best effort
    }
    throw err;
  }
}

function fileOf(ws: string): string {
  return path.join(ws, SUBSCRIPTIONS_FILE);
}

export function readSubscriptions(ws: string): PushSubscriptionRecord[] {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(fileOf(ws), 'utf-8'));
    return Array.isArray(parsed) ? (parsed as PushSubscriptionRecord[]) : [];
  } catch {
    return [];
  }
}

function writeSubscriptions(ws: string, records: PushSubscriptionRecord[]): void {
  atomicWritePrivate(fileOf(ws), JSON.stringify(records, null, 2));
}

export function upsertSubscription(ws: string, rec: PushSubscriptionRecord): void {
  const records = readSubscriptions(ws).filter((r) => r.endpoint !== rec.endpoint);
  records.push(rec);
  writeSubscriptions(ws, records);
}

export function removeSubscription(ws: string, endpoint: string): boolean {
  const records = readSubscriptions(ws);
  const kept = records.filter((r) => r.endpoint !== endpoint);
  if (kept.length === records.length) return false;
  writeSubscriptions(ws, kept);
  return true;
}

/** Lost-phone protection: every device of the workspace stops getting notifications. */
export function removeAllSubscriptions(ws: string): number {
  const records = readSubscriptions(ws);
  if (records.length === 0) return 0;
  writeSubscriptions(ws, []);
  return records.length;
}

export interface SubscriptionPatch {
  prefs?: Partial<Record<PushType, boolean>>;
  quiet?: QuietHours;
  badge?: BadgeSources;
  quota_warn?: QuotaWarn;
}

export function updateSubscription(ws: string, endpoint: string, patch: SubscriptionPatch): PushSubscriptionRecord | null {
  const records = readSubscriptions(ws);
  const rec = records.find((r) => r.endpoint === endpoint);
  if (!rec) return null;
  if (patch.prefs) rec.prefs = { ...rec.prefs, ...patch.prefs };
  if (patch.quiet) rec.quiet = patch.quiet;
  if (patch.badge) rec.badge = patch.badge;
  if (patch.quota_warn !== undefined) rec.quota_warn = patch.quota_warn;
  writeSubscriptions(ws, records);
  return rec;
}

export function updatePrefs(ws: string, endpoint: string, prefs: Partial<Record<PushType, boolean>>): PushSubscriptionRecord | null {
  return updateSubscription(ws, endpoint, { prefs });
}

/** A device belongs to one user at a time: subscribing under a new login drops it from every other workspace. */
export function removeEndpointFromOtherWorkspaces(endpoint: string, keepWs: string): void {
  const keep = path.resolve(keepWs);
  for (const ws of allWorkspaces()) {
    if (ws !== keep) removeSubscription(ws, endpoint);
  }
}
