import type { PublishedRecord, QueueEntry, QueueState } from '@/types/publish-throttle';
import type { PublishLimitSettings } from './limits';

export interface AccountInput {
  workspace: string;
  queue: QueueState;
  /** Free slots on Kleinanzeigen; `null` = unknown or stale, which neither limits nor holds. */
  freeQuota: number | null;
  quotaPercent: number | null;
}

export interface Release {
  workspace: string;
  files: string[];
  nextStartAt?: string;
  waitReason?: 'captcha' | 'quota' | 'limit' | 'cancelled' | 'failed';
}

const HOUR_MS = 3_600_000;

/** Ads the bot rejected less often first, then due ads by earliest expiry, then new ads by enqueue time. */
export function sortQueue(entries: QueueEntry[]): QueueEntry[] {
  return [...entries].sort((a, b) => {
    const byRejections = (a.rejections ?? 0) - (b.rejections ?? 0);
    if (byRejections !== 0) return byRejections;
    if (a.kind !== b.kind) return a.kind === 'due' ? -1 : 1;
    if (a.kind === 'due') {
      const byExpiry = (a.expiresOn ?? '\uffff').localeCompare(b.expiresOn ?? '\uffff');
      if (byExpiry !== 0) return byExpiry;
    }
    return a.enqueuedAt.localeCompare(b.enqueuedAt);
  });
}

/** Whether a quota stop still holds: waiting until the used share is at or below the resume threshold. Unknown quota never holds. */
export function quotaStopHolds(account: Pick<AccountInput, 'freeQuota' | 'quotaPercent'>, resumeAtPercent: number): boolean {
  if (account.freeQuota === null) return false;
  if (resumeAtPercent === 100) return account.freeQuota <= 0;
  return account.quotaPercent !== null && account.quotaPercent > resumeAtPercent;
}

/** Records still inside the rolling window `(now - windowHours, now]`, oldest first. */
export function recordsInWindow(log: PublishedRecord[], windowMs: number, now: Date, workspace?: string): PublishedRecord[] {
  const end = now.getTime();
  const start = end - windowMs;
  return log
    .filter((r) => {
      const at = Date.parse(r.at);
      return at > start && at <= end && (workspace === undefined || r.workspace === workspace);
    })
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** When the budget frees its next slot: the moment enough of the oldest records have left the window. */
export function nextSlotAt(records: PublishedRecord[], used: number, perWindow: number, windowMs: number): string | undefined {
  let toFree = used - perWindow + 1;
  for (const r of records) {
    toFree -= r.count;
    if (toFree <= 0) return new Date(Date.parse(r.at) + windowMs).toISOString();
  }
  return undefined;
}

interface Budget {
  /** Slots left in the window (`Infinity` = no limit). */
  left: number;
  /** Slots used by log records plus reserved files. */
  used: number;
  records: PublishedRecord[];
  /** Reserved files, treated as published at `now` when the next free slot is computed. */
  reserved: number;
}

function budgetFor(
  settings: PublishLimitSettings,
  now: Date,
  log: PublishedRecord[],
  reserved: number,
  workspace?: string,
): Budget {
  if (settings.perWindow === null) return { left: Infinity, used: 0, records: [], reserved };
  const records = recordsInWindow(log, settings.windowHours * HOUR_MS, now, workspace);
  const used = records.reduce((sum, r) => sum + r.count, 0) + reserved;
  return { left: Math.max(0, settings.perWindow - used), used, records, reserved };
}

/** When the next slot frees: reserved and just-released files count as published now. */
function nextFreeSlot(budget: Budget, settings: PublishLimitSettings, now: Date, released = 0): string | undefined {
  if (settings.perWindow === null) return undefined;
  const spent = budget.reserved + released;
  const records = spent > 0 ? [...budget.records, { at: now.toISOString(), workspace: '', count: spent }] : budget.records;
  return nextSlotAt(records, budget.used + released, settings.perWindow, settings.windowHours * HOUR_MS);
}

/** Slots used in the window (published plus reserved) with the planner's budget, and when the next one frees while the window is full. */
export function windowUse(
  settings: PublishLimitSettings,
  now: Date,
  log: PublishedRecord[],
  reserved: number,
  workspace?: string,
): { used: number; limit: number; freeAt?: string } | null {
  if (settings.perWindow === null) return null;
  const budget = budgetFor(settings, now, log, reserved, workspace);
  const freeAt = budget.left <= 0 ? nextFreeSlot(budget, settings, now) : undefined;
  return { used: budget.used, limit: settings.perWindow, ...(freeAt ? { freeAt } : {}) };
}

interface Pending {
  account: AccountInput;
  entries: QueueEntry[];
  /** Free slots for entries inside the general quota; `Infinity` when unknown. */
  quotaLeft: number;
  oldestWaiting: string;
  given: string[];
  givenSet: Set<QueueEntry>;
}

const eligible = (p: Pending, entry: QueueEntry) => !entry.inGeneralQuota || p.quotaLeft > 0;

/** Whether a captcha holds the account: its own stop or, in shared scope, the hold stamped on it when another account hit one. */
export const captchaHeld = (queue: QueueState, shared: boolean): boolean => queue.stop?.reason === 'captcha' || (shared && queue.captchaHold !== undefined);

/**
 * When the one automatic resume of the account's captcha is due (ISO), `undefined` when none follows: hours 0, or a final captcha. The account's own
 * captcha stop decides; without one, the shared hold stamped on it does.
 */
export function captchaResumeAt(queue: QueueState, shared: boolean, hours: number): string | undefined {
  if (hours <= 0) return undefined;
  const cause = queue.stop?.reason === 'captcha' ? queue.stop : shared ? queue.captchaHold : undefined;
  if (!cause || cause.final) return undefined;
  const at = Date.parse(cause.since) + hours * HOUR_MS;
  return Number.isFinite(at) ? new Date(at).toISOString() : undefined;
}

/**
 * Decides which queued files each account may start now. The publish log is the only source of
 * truth for the rolling window; reserved files of running jobs count as used slots. Callers pass
 * every account that has entries, reserved files or a stop (shared scope counts all reservations).
 * The quota brake applies only to entries inside the general quota; other entries obey the window only.
 * Waiting reason priority: captcha > cancelled > failed > quota > limit.
 */
export function planRelease(
  accounts: AccountInput[],
  settings: PublishLimitSettings,
  now: Date,
  publishLog: PublishedRecord[],
): Release[] {
  // Switched off: no window, no quota brake, no stop or pause; everything queued starts at once.
  if (!settings.enabled) {
    return accounts.flatMap((a) => (a.queue.entries.length === 0 ? [] : [{ workspace: a.workspace, files: sortQueue(a.queue.entries).map((e) => e.file) }]));
  }
  const shared = settings.scope === 'shared';
  const sharedReserved = accounts.reduce((sum, a) => sum + a.queue.reserved.length, 0);

  const results = new Map<string, Release>();
  const pending: Pending[] = [];

  for (const account of accounts) {
    const { queue } = account;
    if (queue.entries.length === 0) continue;
    const stop = queue.stop;
    let held: Release['waitReason'];
    if (captchaHeld(queue, shared)) held = 'captcha';
    else if (stop?.reason === 'cancelled' || queue.adminPaused) held = 'cancelled';
    else if (stop?.reason === 'failed') held = 'failed';
    if (held) {
      results.set(account.workspace, { workspace: account.workspace, files: [], waitReason: held });
      continue;
    }
    const quotaBlocked =
      (stop?.reason === 'quota' && quotaStopHolds(account, settings.resumeAtPercent)) ||
      (account.freeQuota !== null && account.freeQuota <= 0);
    pending.push({
      account,
      entries: sortQueue(queue.entries),
      quotaLeft: quotaBlocked ? 0 : (account.freeQuota ?? Infinity),
      oldestWaiting: queue.entries.reduce((m, e) => (e.enqueuedAt < m ? e.enqueuedAt : m), '\uffff'),
      given: [],
      givenSet: new Set(),
    });
  }

  const groups = shared ? [pending] : pending.map((p) => [p]);
  for (const group of groups) {
    if (group.length === 0) continue;
    const budget = budgetFor(
      settings,
      now,
      publishLog,
      shared ? sharedReserved : group[0].account.queue.reserved.length,
      shared ? undefined : group[0].account.workspace,
    );
    group.sort((a, b) => a.oldestWaiting.localeCompare(b.oldestWaiting));

    // One ad per account per turn, longest waiting account first, until the budget is spent.
    let left = budget.left;
    let releasedTotal = 0;
    for (let progressed = true; progressed && left > 0; ) {
      progressed = false;
      for (const p of group) {
        if (left <= 0) break;
        const next = p.entries.find((e) => !p.givenSet.has(e) && eligible(p, e));
        if (!next) continue;
        p.givenSet.add(next);
        p.given.push(next.file);
        if (next.inGeneralQuota) p.quotaLeft -= 1;
        left -= 1;
        releasedTotal += 1;
        progressed = true;
      }
    }

    // Time at which the next slot frees up, counting reserved and just-released files as published now.
    const nextStartAt = settings.perWindow !== null && left <= 0 ? nextFreeSlot(budget, settings, now, releasedTotal) : undefined;

    for (const p of group) {
      const release: Release = { workspace: p.account.workspace, files: p.given };
      const eligibleLeft = p.entries.some((e) => !p.givenSet.has(e) && eligible(p, e));
      if (p.given.length === 0) release.waitReason = eligibleLeft ? 'limit' : 'quota';
      if (eligibleLeft && nextStartAt) release.nextStartAt = nextStartAt;
      results.set(p.account.workspace, release);
    }
  }

  return accounts.flatMap((a) => results.get(a.workspace) ?? []);
}
