import { recordMessageCounts } from '@/lib/store/history';
import { checkKaAccount } from '@/lib/store/ka-account';
import type { ConversationsResponse } from '@/types/message';

/**
 * Keep the unread and conversation counts of a conversation list answer in the `messages-counts` dataset: counts
 * only, never a name or a text. A list of another Kleinanzeigen account than the stored one writes nothing. Never throws.
 */
export async function storeMessageCounts(workspace: string, userId: number | null, answer: Partial<ConversationsResponse>): Promise<void> {
  const unread = answer.numUnreadMessages;
  const conversations = answer._meta?.numFound;
  if (typeof unread !== 'number' || typeof conversations !== 'number') return;
  try {
    if (await checkKaAccount(workspace, userId) === 'account_changed') return;
    await recordMessageCounts(workspace, { unread, conversations });
  } catch (err) {
    console.warn(`[messaging] counts not stored for ${workspace}:`, err instanceof Error ? err.message : err);
  }
}
