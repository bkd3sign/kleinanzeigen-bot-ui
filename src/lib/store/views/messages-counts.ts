import { dataset } from '../dataset';
import type { MessageCountsCurrent } from '../history-datasets';

/** Unread messages and conversations at the last reading; null before the first one. */
export const readMessageCounts = (ws: string): MessageCountsCurrent | null => dataset<MessageCountsCurrent>('messages-counts', ws).read();
