import path from 'path';
import type { ListedAd } from '@/lib/ads/ad-list';
import { generalQuotaSnapshot } from '@/lib/stats/quota';
import { getUserWorkspace, loadUsers } from '@/lib/yaml/users';
import type { AccountInput } from './plan';
import { readQueue } from './store';

/** Every workspace that can hold a queue: the caller's, each user's and the bot dir itself (single-user layout). */
export function queueWorkspaces(callerWorkspace?: string): string[] {
  const all = [
    ...(callerWorkspace ? [callerWorkspace] : []),
    ...(loadUsers()?.users ?? []).map((u) => getUserWorkspace(u.id)),
    process.env.BOT_DIR || process.cwd(),
  ];
  const seen = new Set<string>();
  return all.filter((ws) => {
    const key = path.resolve(ws);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Every account with queued or reserved files or a stop; the shared budget needs all of them, the caller's listing is reused.
 * `onlyCaller` plans just the caller's account (under a per-account limit the others do not matter, and their quota numbers are not read).
 */
export function accountInputs(callerWorkspace?: string, callerListed?: ListedAd[], onlyCaller = false): AccountInput[] {
  const accounts: AccountInput[] = [];
  for (const workspace of onlyCaller && callerWorkspace ? [callerWorkspace] : queueWorkspaces(callerWorkspace)) {
    const queue = readQueue(workspace);
    if (queue.entries.length === 0 && queue.reserved.length === 0 && !queue.stop && !queue.adminPaused && !queue.captchaHold) continue;
    const needsQuota = queue.entries.length > 0 || queue.stop?.reason === 'quota';
    const quota = needsQuota ? generalQuotaSnapshot(workspace, workspace === callerWorkspace ? callerListed : undefined) : undefined;
    accounts.push({ workspace, queue, freeQuota: quota?.free ?? null, quotaPercent: quota?.percent ?? null });
  }
  return accounts;
}

/** The id of the user owning `workspace`; the scheduler's id when it has no user (single-user bot dir). */
export function ownerOf(workspace: string): string {
  const own = path.resolve(workspace);
  return (loadUsers()?.users ?? []).find((u) => path.resolve(getUserWorkspace(u.id)) === own)?.id ?? 'scheduler';
}
