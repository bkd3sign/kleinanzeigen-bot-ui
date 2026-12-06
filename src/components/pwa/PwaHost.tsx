'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { useToast } from '@/components/ui';
import { useDraftUploadTrigger } from '@/hooks/useDraftUploadTrigger';
import { createDraftLogoutGuard } from '@/lib/pwa/draft-logout-guard';
import { logoutGuards } from '@/lib/pwa/logout-guards';
import { useJobs } from '@/hooks/useJobs';
import { useResponderStatus, useUnreadCount } from '@/hooks/useMessages';
import { computeBadgeCount, useBadgeSources } from '@/lib/pwa/badge';
import { healPushSubscription, reconcileDeviceOwnership } from '@/lib/pwa/push-device';
import { syncAppBadge } from '@/lib/pwa/sw-client';
import { applyRemoteInvalidate } from '@/lib/pwa/query-sync';
import { listenTabMessages } from '@/lib/pwa/tab-sync';
import { InstallHint } from './InstallHint';
import { ShareInboxNotice } from './ShareInboxNotice';
import type { Job } from '@/types/bot';

const NO_JOBS: Job[] = [];

/** The number on the app icon, from data the app polls anyway and this device's choice of what to count. */
function useAppBadge(userId: string | undefined, isAdmin: boolean): void {
  const unread = useUnreadCount().data?.numUnreadMessages ?? 0;
  // Same definition as the server's badge source: suggestions to approve plus failed sends to retry.
  const reviews = useResponderStatus().data?.pendingReplies?.filter((p) => p.status === 'pending' || p.status === 'error').length ?? 0;
  // Admins get every user's newest 10 jobs from the shared query, which can miss their own older ones: they ask for their
  // own (a second poll, but a correct count). Everyone else shares the query the job pill and the MFA overlay poll.
  const allJobs = useJobs(undefined, isAdmin).data?.jobs;
  const jobs = useMemo(() => (allJobs ?? NO_JOBS).filter((j) => j.user_id === userId), [allJobs, userId]);
  const sources = useBadgeSources();

  useEffect(() => {
    syncAppBadge(computeBadgeCount({ unread, reviews, jobs }, sources));
  }, [unread, reviews, jobs, sources]);

  // Leaving the signed-in app (logout) must not leave the last number on the icon.
  useEffect(() => () => syncAppBadge(0), []);
}

/**
 * The one place of the app shell for installed-app features: push self-healing and device ownership, signals
 * from other windows, the icon badge and the install hint. Later PWA features hook in here, not into `AppShell`.
 */
export function PwaHost() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id;
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useAppBadge(userId, user?.role === 'admin');
  useDraftUploadTrigger();

  // Pending offline drafts of this user are asked about before a logout (the guard list lives in logout-guards).
  useEffect(() => {
    if (!userId) return;
    const guard = createDraftLogoutGuard(userId, (type, message) => toastRef.current(type, message));
    logoutGuards.push(guard);
    return () => {
      const at = logoutGuards.indexOf(guard);
      if (at >= 0) logoutGuards.splice(at, 1);
    };
  }, [userId]);

  // On every start and login: drop a previous user's subscription (forced logouts never cleaned up), renew a lost one.
  useEffect(() => {
    if (!userId) return;
    void reconcileDeviceOwnership(userId).then(() => healPushSubscription(userId));
  }, [userId]);

  // Logout/login of other windows are handled by AuthProvider (also for pages outside this shell); here only data changes.
  useEffect(() => listenTabMessages((message) => {
    if (message.type === 'invalidate') applyRemoteInvalidate(queryClient, message.keys);
  }), [queryClient]);

  return (
    <>
      <InstallHint />
      <ShareInboxNotice />
    </>
  );
}
