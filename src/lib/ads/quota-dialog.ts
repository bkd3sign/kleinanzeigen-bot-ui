// The one quota dialog of the app: callers (publish entry points, „Wiederholen“) ask imperatively and wait for the
// choice, the host in the app shell shows it. A second request while one is open waits its turn (never dropped silently).

import type { QuotaChoice } from '@/lib/ads/quota-publish';
import type { QuotaDialogPlan } from '@/lib/ads/quota-view';

export interface QuotaDialogRequest {
  plan: QuotaDialogPlan;
  resolve(choice: QuotaChoice): void;
}

let queue: QuotaDialogRequest[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function askQuotaDialog(plan: QuotaDialogPlan): Promise<QuotaChoice> {
  return new Promise((resolve) => {
    queue = [...queue, { plan, resolve }];
    emit();
  });
}

/** The dialog on screen (first of the queue), null when none. The same object until the queue changes. */
export function currentQuotaDialog(): QuotaDialogRequest | null {
  return queue[0] ?? null;
}

export function subscribeQuotaDialog(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The user's choice for the dialog on screen. */
export function answerQuotaDialog(choice: QuotaChoice): void {
  const [first, ...rest] = queue;
  if (!first) return;
  queue = rest;
  first.resolve(choice);
  emit();
}
