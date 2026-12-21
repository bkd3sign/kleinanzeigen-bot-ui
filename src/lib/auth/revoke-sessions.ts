import { removeAllSubscriptions } from '@/lib/push/store';

/**
 * After a password change: invalidate every issued access/refresh token (token_version bump)
 * and drop all push devices of the account, so a lost phone stops receiving notifications.
 * The caller saves users.yaml afterwards.
 */
export async function revokeSessions(entry: { token_version?: number }, workspace: string): Promise<void> {
  entry.token_version = (entry.token_version ?? 0) + 1;
  await removeAllSubscriptions(workspace);
}
