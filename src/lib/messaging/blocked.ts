import { ApiError } from '@/lib/api/client';
import { localClock } from '@/lib/format-date';
import { BLOCKED_MESSAGES, type BlockReason, type ProfileOwner } from './blocked-messages';

/** `blocked` of a 503 answer of /api/messages and /api/messages/[id]. */
export interface BlockedInfo {
  reason: BlockReason;
  owner?: ProfileOwner;
  /** Epoch ms of the next automatic attempt, only for `refused` during an active throttle. */
  retryAt?: number;
}

function isBlockedInfo(value: unknown): value is BlockedInfo {
  return typeof value === 'object' && value !== null && 'reason' in value && (value.reason === 'profile-busy' || value.reason === 'refused');
}

/** The block carried by a failed messages request, or null for any other error. */
export function readBlocked(error: unknown): BlockedInfo | null {
  if (!(error instanceof ApiError) || error.status !== 503) return null;
  const body = error.body;
  if (typeof body !== 'object' || body === null || !('blocked' in body)) return null;
  return isBlockedInfo(body.blocked) ? body.blocked : null;
}

/** The sentence under „Nachrichten gerade nicht abrufbar“; a refusal names the next attempt when the server knows it. */
export function describeBlocked(blocked: BlockedInfo, detail: string): string {
  if (blocked.reason === 'profile-busy') return BLOCKED_MESSAGES[blocked.owner ?? 'bot'];
  const clock = blocked.retryAt === undefined ? null : localClock(blocked.retryAt);
  return clock ? `Kleinanzeigen lehnt den Abruf gerade ab. Neuer Versuch automatisch um ${clock}.` : detail;
}
