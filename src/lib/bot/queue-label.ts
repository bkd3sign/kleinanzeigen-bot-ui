import { nextStartText } from '@/lib/publish-queue-text';
import type { PublishQueueState } from '@/types/publish-queue';

/** The schedule card's second line: when the account's waiting publish queue starts next (on the viewer's clock, like every client time); null while nothing waits. */
export function queueLineOf(queue: PublishQueueState | undefined): string | null {
  if (!queue || queue.waiting === 0) return null;
  if (queue.stop || queue.admin_paused) return 'Warteschlange angehalten';
  const next = nextStartText(queue.next_start_at);
  return next ? `Warteschlange: ${next}` : null;
}
