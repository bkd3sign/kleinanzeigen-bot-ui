import path from 'path';
import fs from 'fs';
import { atomicWritePrivate, readSubscriptions } from './store';
import { isQuietNow, sendPush, wantsType } from './send';
import { allWorkspaces } from './workspaces';
import type { PushMessage } from './types';

// Pushes marked `deferKey` that arrive inside a device's quiet window wait here (per workspace, persisted) and go out once the window ends.
// Like the subscription store, every function is synchronous between read and write.

const DEFERRED_FILE = '.push-deferred.json';

export interface DeferredPush {
  endpoint: string;
  key: string;
  msg: PushMessage;
  queuedAt: string;
}

const fileOf = (ws: string): string => path.join(ws, DEFERRED_FILE);

export function readDeferred(ws: string): DeferredPush[] {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(fileOf(ws), 'utf-8'));
    return Array.isArray(parsed) ? (parsed as DeferredPush[]) : [];
  } catch {
    return [];
  }
}

function writeDeferred(ws: string, entries: DeferredPush[]): void {
  if (entries.length === 0) fs.rmSync(fileOf(ws), { force: true });
  else atomicWritePrivate(fileOf(ws), JSON.stringify(entries, null, 2));
}

/** Keeps `msg` for the device until its quiet window ends; replaces what this key already holds for that device (the latest state wins). */
export function deferPush(ws: string, endpoint: string, msg: PushMessage): void {
  if (!msg.deferKey) return;
  const kept = readDeferred(ws).filter((d) => !(d.endpoint === endpoint && d.key === msg.deferKey));
  kept.push({ endpoint, key: msg.deferKey, msg, queuedAt: new Date().toISOString() });
  writeDeferred(ws, kept);
}

/** Whether a deferred message is still worth sending; `holds` answers for a `deferCheck`. */
export type StillHolds = (check: NonNullable<PushMessage['deferCheck']>) => boolean;

/**
 * Sends what waited for the end of a quiet window: per device whose window is over. Entries of a deleted device or of a type the device no longer wants
 * are dropped, and so is a stop that does not hold any more. Never throws.
 */
export async function flushDeferredPushes(holds: StillHolds, now = new Date()): Promise<void> {
  for (const ws of allWorkspaces()) {
    try {
      const entries = readDeferred(ws);
      if (entries.length === 0) continue;
      const subs = new Map(readSubscriptions(ws).map((s) => [s.endpoint, s]));
      const waiting: DeferredPush[] = [];
      const due: DeferredPush[] = [];
      for (const entry of entries) {
        const sub = subs.get(entry.endpoint);
        if (!sub || !wantsType(sub, entry.msg.type)) continue;
        if (isQuietNow(sub.quiet, now)) waiting.push(entry);
        else due.push(entry);
      }
      if (waiting.length !== entries.length) writeDeferred(ws, waiting);
      for (const entry of due) {
        if (entry.msg.deferCheck && !holds(entry.msg.deferCheck)) continue;
        await sendPush(ws, entry.msg, { endpoint: entry.endpoint, now });
      }
    } catch (err) {
      console.warn('[push] deferred flush failed:', err instanceof Error ? err.message : err);
    }
  }
}
