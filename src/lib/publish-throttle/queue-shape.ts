import { toNFC } from '@/lib/images/normalize';
import type { PublishedRecord, QueueEntry, QueueState, QueueStop } from '@/types/publish-throttle';

// What a stored queue or publish log may contain. Used by the dataset schemas and by the readers: malformed
// elements are dropped, the account then runs as if it had none.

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

/** A stop with a known reason, detail and a start time; anything else is dropped. */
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

export const isPublishedRecord = (item: unknown): item is PublishedRecord => {
  if (typeof item !== 'object' || item === null) return false;
  const rec = item as PublishedRecord;
  return Number.isFinite(Date.parse(rec.at)) && typeof rec.count === 'number' && Number.isFinite(rec.count);
};

const normalized = (e: StoredEntry): QueueEntry => ({ ...e, inGeneralQuota: e.inGeneralQuota ?? true, keepOld: e.keepOld === true });

/** Keeps the elements that pass the check; reports when some were dropped. */
function keepValid<T>(items: unknown[], isValid: (item: unknown) => item is T, label: string): T[] {
  const kept = items.filter(isValid);
  if (kept.length !== items.length) {
    console.warn(`[publish-throttle] ${label}: dropped ${items.length - kept.length} malformed element(s)`);
  }
  return kept;
}

const emptyQueue = (): QueueState => ({ entries: [], reserved: [] });

/** The queue a stored value stands for; anything that is not an object is an empty queue. */
export function sanitizeQueue(raw: unknown, label = 'publish-queue'): QueueState {
  if (raw === null || typeof raw !== 'object') return emptyQueue();
  const obj = raw as Partial<QueueState>;
  const reserved = Array.isArray(obj.reserved) ? keepValid(obj.reserved, isString, label) : [];
  const held = new Set(reserved.map(toNFC));
  // Only the entries of files that are still reserved are kept: a settled or dropped file takes its entry with it.
  const reservedEntries = Array.isArray(obj.reservedEntries) ? keepValid(obj.reservedEntries, isEntry, label).map(normalized).filter((e) => held.has(toNFC(e.file))) : [];
  return {
    entries: Array.isArray(obj.entries) ? keepValid(obj.entries, isEntry, label).map(normalized) : [],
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

/** The records of a stored publish log; malformed ones are dropped. */
export function sanitizePublishLog(raw: unknown, label = 'publish-log'): PublishedRecord[] {
  return Array.isArray(raw) ? keepValid(raw, isPublishedRecord, label) : [];
}
