import path from 'path';
import { toNFC } from '@/lib/images/normalize';
import { dataset } from '@/lib/store/dataset';
import { botDir } from '@/lib/store/file';
import { updateWithLegacy } from '@/lib/store/legacy/dual-write';
import { publishLogFloorHours } from '@/lib/store/retention';
import type { PublishedRecord, QueueEntry, QueueState } from '@/types/publish-throttle';
import { sanitizePublishLog, sanitizeQueue } from './queue-shape';

/** The account's queue as stored, sanitized. A fresh copy: callers change it. */
export function readQueue(workspace: string): QueueState {
  return sanitizeQueue(dataset<QueueState>('publish-queue', workspace).read());
}

/** Stores paths NFC-normalized. `reservedAt` follows the reservation: stamped once when the first file is reserved, kept while any reservation runs. */
function normalize(state: QueueState): QueueState {
  const reservedAt = state.reserved.length > 0
    ? (state.reservedAt ?? new Date().toISOString())
    : undefined;
  return sanitizeQueue({
    ...state,
    // Explicit undefined overwrites a stale `reservedAt` that ...state carried while nothing is reserved.
    reservedAt,
    entries: state.entries.map((e) => ({ ...e, file: toNFC(e.file) })),
    reserved: state.reserved.map(toNFC),
    ...(state.reservedEntries ? { reservedEntries: state.reservedEntries.map((e) => ({ ...e, file: toNFC(e.file) })) } : {}),
  });
}

/**
 * Changes the queue as a read-modify-write under the dataset's cross-process lock: `fn` gets the state stored at that moment
 * (a private copy) and returns the next one, or undefined to leave it as it is. Concurrent changes, also from another bundle
 * of this process, queue up behind each other and each sees the result of the one before. The legacy file follows the stored state.
 */
export async function updateQueue<R = void>(
  workspace: string,
  fn: (cur: QueueState) => { state?: QueueState; result: R },
): Promise<R> {
  let result!: R;
  await updateWithLegacy<QueueState>('publish-queue', workspace, (stored) => {
    const cur = sanitizeQueue(stored);
    const out = fn(cur);
    result = out.result;
    return normalize(out.state ?? cur);
  });
  return result;
}

/** Replaces the whole queue. For a change that depends on the current state use `updateQueue`: a state computed from an earlier read can overwrite a concurrent change. */
export async function writeQueue(workspace: string, state: QueueState): Promise<void> {
  await updateQueue(workspace, () => ({ state, result: undefined }));
}

/** Adds entries not yet queued or part of the running batch (matched by NFC file path); known ones stay untouched. */
export async function enqueue(workspace: string, entries: QueueEntry[]): Promise<{ added: number; existing: number }> {
  return updateQueue(workspace, (state) => {
    const known = new Set([...state.entries.map((e) => toNFC(e.file)), ...state.reserved.map(toNFC)]);
    let added = 0;
    let existing = 0;
    for (const entry of entries) {
      const file = toNFC(entry.file);
      if (known.has(file)) {
        existing++;
        continue;
      }
      known.add(file);
      state.entries.push({ ...entry, file });
      added++;
    }
    return { state: added > 0 ? state : undefined, result: { added, existing } };
  });
}

export async function removeFromQueue(workspace: string, files: string[]): Promise<number> {
  const drop = new Set(files.map(toNFC));
  return updateQueue(workspace, (state) => {
    const before = state.entries.length;
    state.entries = state.entries.filter((e) => !drop.has(toNFC(e.file)));
    const removed = before - state.entries.length;
    return { state: removed > 0 ? state : undefined, result: removed };
  });
}

/** Drops every queue entry inside `dir` (an ad folder that was moved away or removed). */
export async function removeFolderFromQueue(workspace: string, dir: string): Promise<void> {
  const prefix = `${toNFC(path.relative(workspace, dir))}/`;
  await updateQueue(workspace, (state) => {
    const kept = state.entries.filter((e) => !toNFC(e.file).startsWith(prefix));
    return { state: kept.length === state.entries.length ? undefined : { ...state, entries: kept }, result: undefined };
  });
}

/** The server-wide publish log; malformed records are dropped. */
export function readPublishLog(): PublishedRecord[] {
  return sanitizePublishLog(dataset<PublishedRecord[]>('publish-log', botDir()).read());
}

/** Drops the log records of workspaces `keep` rejects; the log is rewritten only when something goes. Returns how many were dropped. */
export async function prunePublishLog(keep: (workspace: string) => boolean): Promise<number> {
  let dropped = 0;
  const records = readPublishLog();
  if (records.every((r) => keep(r.workspace))) return 0;
  await updateWithLegacy<PublishedRecord[]>('publish-log', botDir(), (cur) => {
    const all = sanitizePublishLog(cur);
    const kept = all.filter((r) => keep(r.workspace));
    dropped = all.length - kept.length;
    return kept;
  });
  return dropped;
}

/** Appends to the server-wide log and drops records older than the widest throttle window (plus its margin). */
export async function recordPublished(rec: PublishedRecord): Promise<void> {
  const cutoff = Date.now() - publishLogFloorHours() * 3_600_000;
  await updateWithLegacy<PublishedRecord[]>('publish-log', botDir(), (cur) => [
    ...sanitizePublishLog(cur).filter((r) => Date.parse(r.at) >= cutoff),
    rec,
  ]);
}
