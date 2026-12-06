'use client';

import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useToast } from '@/components/ui';
import { makeQuotaDeps } from '@/lib/ads/quota-deps';
import { publishWithQuota, type PublishOutcome, type PublishRequest } from '@/lib/ads/quota-publish';

/**
 * `POST /api/bot/publish` with the quota step: a dialog before the request when the last count says it matters and
 * again when the route answers 409 `quota_full`. Resolves `started` / `cancelled` / `draft`; other errors throw.
 * Every publish entry point goes through this, after its own confirmations (the outdated-ads dialog comes first).
 */
export function usePublishWithQuota(): (req: PublishRequest) => Promise<PublishOutcome> {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  return useCallback(
    (req) => publishWithQuota(req, makeQuotaDeps(queryClient, () => toast('info', 'Kontingent wird abgeglichen …'))),
    [queryClient, toast],
  );
}

/**
 * Toast for the end of a publish: the start text, or why nothing started (the ad stays saved either way). Returns whether a job
 * started. `cancelledText`: what the entry point says when the user backed out (the form: „Gespeichert – …“).
 */
export function reportPublishOutcome(
  toast: (type: 'success' | 'info', message: string) => void,
  outcome: PublishOutcome,
  startedText: string,
  cancelledText = 'Veröffentlichung abgebrochen',
  draftText = 'Als Entwurf gespeichert – nicht veröffentlicht',
): boolean {
  if (outcome.status === 'started') toast('success', startedText);
  else toast('info', outcome.status === 'draft' ? draftText : cancelledText);
  return outcome.status === 'started';
}
