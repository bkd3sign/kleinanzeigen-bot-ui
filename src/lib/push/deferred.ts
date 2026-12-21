import { dataset } from '@/lib/store/dataset';
import { readSubscriptions } from './store';
import { isQuietNow, sendPush, wantsType } from './send';
import { allWorkspaces } from './workspaces';
import type { DeferredPush, PushMessage } from './types';

// Pushes marked `deferKey` that arrive inside a device's quiet window wait here (dataset `push-deferred`, per workspace)
// and go out once the window ends. Every change is an update under the file lock.

const deferred = (ws: string) => dataset<DeferredPush[]>('push-deferred', ws);

const sameEntry = (a: DeferredPush, b: DeferredPush): boolean => a.endpoint === b.endpoint && a.key === b.key && a.queuedAt === b.queuedAt;

export function readDeferred(ws: string): DeferredPush[] {
  return structuredClone(deferred(ws).read() ?? []);
}

/** Keeps `msg` for the device until its quiet window ends; replaces what this key already holds for that device (the latest state wins). */
export async function deferPush(ws: string, endpoint: string, msg: PushMessage): Promise<void> {
  if (!msg.deferKey) return;
  const key = msg.deferKey;
  await deferred(ws).update((cur) => [
    ...(cur ?? []).filter((d) => !(d.endpoint === endpoint && d.key === key)),
    { endpoint, key, msg, queuedAt: new Date().toISOString() },
  ]);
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
      if (waiting.length !== entries.length) {
        // Only what this pass settled leaves; an entry queued meanwhile stays.
        const settled = entries.filter((entry) => !waiting.includes(entry));
        await deferred(ws).update((cur) => (cur ?? []).filter((entry) => !settled.some((s) => sameEntry(s, entry))));
      }
      for (const entry of due) {
        if (entry.msg.deferCheck && !holds(entry.msg.deferCheck)) continue;
        await sendPush(ws, entry.msg, { endpoint: entry.endpoint, now });
      }
    } catch (err) {
      console.warn('[push] deferred flush failed:', err instanceof Error ? err.message : err);
    }
  }
}
