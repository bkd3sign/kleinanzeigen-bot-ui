import fs from 'fs';
import path from 'path';
import { atomicWritePrivate } from '@/lib/push/store';
import { toNFC } from '@/lib/images/normalize';
import type { PublishedRecord, QueueEntry, QueueState, QueueStop } from '@/types/publish-throttle';

const LOG_RETENTION_MS = 6 * 60 * 60 * 1000;

function logPath(): string {
  return path.join(process.env.BOT_DIR || process.cwd(), '.temp', 'publish-log.json');
}

function queuePath(workspace: string): string {
  return path.join(workspace, '.temp', 'publish-queue.json');
}

function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  atomicWritePrivate(file, JSON.stringify(data, null, 2));
}

/** Missing file is the normal empty case; any other read or parse error is reported and treated as empty. */
function readJson(file: string): unknown {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn(`[publish-throttle] ${file} could not be read, ignoring it:`, err instanceof Error ? err.message : err);
    }
    return undefined;
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    console.warn(`[publish-throttle] ${file} is not valid JSON, ignoring it:`, err instanceof Error ? err.message : err);
    return undefined;
  }
}

/** Keeps the elements that pass the check; reports when some were dropped. */
function keepValid<T>(items: unknown[], isValid: (item: unknown) => item is T, file: string): T[] {
  const kept = items.filter(isValid);
  if (kept.length !== items.length) {
    console.warn(`[publish-throttle] ${file}: dropped ${items.length - kept.length} malformed element(s)`);
  }
  return kept;
}

type StoredEntry = Omit<QueueEntry, 'inGeneralQuota' | 'keepOld'> & { inGeneralQuota?: boolean; keepOld?: boolean };

const isEntry = (item: unknown): item is StoredEntry => {
  if (typeof item !== 'object' || item === null) return false;
  const e = item as Record<string, unknown>;
  const optional = (v: unknown, type: 'string' | 'number' | 'boolean') => v === undefined || typeof v === type;
  return typeof e.file === 'string'
    && (e.kind === 'due' || e.kind === 'new')
    && typeof e.enqueuedAt === 'string'
    && (e.source === 'schedule' || e.source === 'manual')
    && typeof e.feesConfirmed === 'boolean'
    && optional(e.inGeneralQuota, 'boolean')
    && optional(e.keepOld, 'boolean')
    && optional(e.expiresOn, 'string')
    && optional(e.rejections, 'number')
    && optional(e.adId, 'number');
};

const STOP_REASONS = ['captcha', 'quota', 'cancelled', 'failed'];
const STOP_DETAILS = ['login', 'payment', 'failures'];

/** A stop with a known reason, detail and a start time; anything else is dropped (the account then runs as if it had none). */
const isStop = (item: unknown): item is QueueStop => {
  if (typeof item !== 'object' || item === null) return false;
  const s = item as Record<string, unknown>;
  return STOP_REASONS.includes(s.reason as string)
    && (s.detail === undefined || STOP_DETAILS.includes(s.detail as string))
    && typeof s.since === 'string'
    && (s.used === undefined || typeof s.used === 'number')
    && (s.limit === undefined || typeof s.limit === 'number')
    && (s.final === undefined || s.final === true);
};

const isAdminPause = (item: unknown): item is NonNullable<QueueState['adminPaused']> =>
  typeof item === 'object' && item !== null && 'since' in item && typeof item.since === 'string';

const isCaptchaHold = (item: unknown): item is NonNullable<QueueState['captchaHold']> =>
  typeof item === 'object' && item !== null && 'since' in item && typeof item.since === 'string' && 'source' in item && typeof item.source === 'string'
  && (!('final' in item) || item.final === undefined || item.final === true);

const isString = (item: unknown): item is string => typeof item === 'string';

const isPublishedRecord = (item: unknown): item is PublishedRecord => {
  if (typeof item !== 'object' || item === null) return false;
  const rec = item as PublishedRecord;
  return Number.isFinite(Date.parse(rec.at)) && typeof rec.count === 'number' && Number.isFinite(rec.count);
};

const normalized = (e: StoredEntry): QueueEntry => ({ ...e, inGeneralQuota: e.inGeneralQuota ?? true, keepOld: e.keepOld === true });

export function readQueue(workspace: string): QueueState {
  const file = queuePath(workspace);
  const raw = readJson(file);
  if (raw === null || typeof raw !== 'object') return { entries: [], reserved: [] };
  const obj = raw as Partial<QueueState>;
  const reserved = Array.isArray(obj.reserved) ? keepValid(obj.reserved, isString, file) : [];
  const held = new Set(reserved.map(toNFC));
  // Only the entries of files that are still reserved are kept: a settled or dropped file takes its entry with it.
  const reservedEntries = Array.isArray(obj.reservedEntries) ? keepValid(obj.reservedEntries, isEntry, file).map(normalized).filter((e) => held.has(toNFC(e.file))) : [];
  return {
    entries: Array.isArray(obj.entries) ? keepValid(obj.entries, isEntry, file).map(normalized) : [],
    reserved,
    ...(reservedEntries.length > 0 ? { reservedEntries } : {}),
    ...(isStop(obj.stop) ? { stop: obj.stop } : {}),
    ...(isAdminPause(obj.adminPaused) ? { adminPaused: obj.adminPaused } : {}),
    ...(isCaptchaHold(obj.captchaHold) ? { captchaHold: obj.captchaHold } : {}),
    ...(obj.captchaAutoResumed === true ? { captchaAutoResumed: true as const } : {}),
    ...(typeof obj.reservedAt === 'string' ? { reservedAt: obj.reservedAt } : {}),
    ...(typeof obj.failures === 'number' && obj.failures > 0 ? { failures: obj.failures } : {}),
  };
}

/** Stores paths NFC-normalized. */
export function writeQueue(workspace: string, state: QueueState): void {
  writeJson(queuePath(workspace), {
    ...state,
    entries: state.entries.map((e) => ({ ...e, file: toNFC(e.file) })),
    reserved: state.reserved.map(toNFC),
    ...(state.reservedEntries ? { reservedEntries: state.reservedEntries.map((e) => ({ ...e, file: toNFC(e.file) })) } : {}),
  });
}

/** Adds entries not yet queued or part of the running batch (matched by NFC file path); known ones stay untouched. */
export function enqueue(workspace: string, entries: QueueEntry[]): { added: number; existing: number } {
  const state = readQueue(workspace);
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
  if (added > 0) writeQueue(workspace, state);
  return { added, existing };
}

export function removeFromQueue(workspace: string, files: string[]): number {
  const state = readQueue(workspace);
  const drop = new Set(files.map(toNFC));
  const before = state.entries.length;
  state.entries = state.entries.filter((e) => !drop.has(toNFC(e.file)));
  const removed = before - state.entries.length;
  if (removed > 0) writeQueue(workspace, state);
  return removed;
}

/** Drops every queue entry inside `dir` (an ad folder that was moved away or removed). */
export function removeFolderFromQueue(workspace: string, dir: string): void {
  const prefix = `${toNFC(path.relative(workspace, dir))}/`;
  const state = readQueue(workspace);
  const kept = state.entries.filter((e) => !toNFC(e.file).startsWith(prefix));
  if (kept.length === state.entries.length) return;
  writeQueue(workspace, { ...state, entries: kept });
}

/** The server-wide publish log; malformed records are dropped. */
export function readPublishLog(): PublishedRecord[] {
  const file = logPath();
  const raw = readJson(file);
  return Array.isArray(raw) ? keepValid(raw, isPublishedRecord, file) : [];
}

/** Drops the log records of workspaces `keep` rejects; the file is rewritten only when something goes. Returns how many were dropped. */
export function prunePublishLog(keep: (workspace: string) => boolean): number {
  const records = readPublishLog();
  const kept = records.filter((r) => keep(r.workspace));
  if (kept.length === records.length) return 0;
  writeJson(logPath(), kept);
  return records.length - kept.length;
}

/** Appends to the server-wide log and drops records older than the retention window. */
export function recordPublished(rec: PublishedRecord): void {
  const cutoff = Date.now() - LOG_RETENTION_MS;
  const kept = readPublishLog().filter((r) => Date.parse(r.at) >= cutoff);
  kept.push(rec);
  writeJson(logPath(), kept);
}
