/**
 * Marks a `messaging-status` observer as a mounted Nachrichten view (query `meta`). The global
 * MfaOverlay observes the same query on every page and must not count as one: refreshing and polling
 * the status after a login is only worth it where someone looks at it.
 */
export const MESSAGES_VIEW_META = { view: 'messages' } as const;

interface ObservedQuery {
  observers: Array<{ options: { meta?: Record<string, unknown> } }>;
}

/** Whether a Nachrichten view currently observes this query. */
export function hasMessagesView(query: ObservedQuery | undefined): boolean {
  return query?.observers.some((o) => o.options.meta?.view === MESSAGES_VIEW_META.view) ?? false;
}
