'use client';

import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui';
import { invalidatePublishQueue } from '@/hooks/usePublishQueue';
import { makeQuotaDeps } from '@/lib/ads/quota-deps';
import { publishWithQuota, type PublishOutcome, type PublishRequest } from '@/lib/ads/quota-publish';
import { publishToasts } from '@/lib/publish-toast';

/**
 * `POST /api/bot/publish` with the quota step: a dialog before the request when the last count says it matters and
 * again when the route answers 409 `quota_full`. Resolves `started` / `queued` / `cancelled` / `draft`; other errors throw.
 * Every publish entry point goes through this, after its own confirmations (the outdated-ads dialog comes first).
 */
export function usePublishWithQuota(): (req: PublishRequest) => Promise<PublishOutcome> {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useCallback(
    async (req) => {
      const outcome = await publishWithQuota(req, makeQuotaDeps(queryClient, () => toast('info', 'Kontingent wird abgeglichen …')));
      if (outcome.status === 'started' || outcome.status === 'queued') invalidatePublishQueue(queryClient);
      return outcome;
    },
    [queryClient, toast],
  );
}

/**
 * Toasts for the end of a publish: the start text, when and why ads wait instead, or why nothing happened (the ad stays saved either
 * way). Returns whether a job started. `cancelledText`: what the entry point says when the user backed out (the form: a saved note).
 */
export function reportPublishOutcome(
  toast: (type: 'success' | 'info', message: string) => void,
  outcome: PublishOutcome,
  startedText: string,
  cancelledText?: string,
  draftText?: string,
): boolean {
  for (const t of publishToasts(outcome, { started: startedText, cancelled: cancelledText, draft: draftText })) toast(t.type, t.message);
  return outcome.status === 'started';
}
