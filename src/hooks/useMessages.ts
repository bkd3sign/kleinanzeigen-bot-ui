'use client';

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import type { BuyerActivityData, ConversationsResponse, ConversationDetail, KaProfileData, ResponderStatus } from '@/types/message';
import type { LoginLoopState } from '@/lib/vnc/loop-state';
import { MESSAGES_VIEW_META } from '@/lib/messaging/status-view';
import { readBlocked } from '@/lib/messaging/blocked';

interface MessagingStatus {
  status: 'ready' | 'starting' | 'logging_in' | 'error' | 'not_started' | 'browserless' | 'awaiting_mfa';
  userId: number | null;
  numUnreadMessages?: number;
  botCommand?: string | null;
  error?: string;
  /** The last browser login ended in a Kleinanzeigen redirect loop. */
  loginLoop?: LoginLoopState;
}

/** @param opts.view true on the Nachrichten page: marks the observer as a mounted messages view (see status-view). */
export function useMessagingStatus(opts: { view?: boolean } = {}) {
  return useQuery<MessagingStatus>({
    queryKey: ['messaging-status'],
    meta: opts.view ? MESSAGES_VIEW_META : undefined,
    queryFn: () => api.get('/api/messages/status'),
    retry: 2,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      // Keep polling while session is starting up or waiting for MFA
      if (status === 'starting' || status === 'logging_in') return 3000;
      if (status === 'awaiting_mfa') return 5000;
      // Poll periodically in browserless mode to detect when bot finishes
      if (status === 'browserless') return 10000;
      return false;
    },
  });
}

export function useStartMessaging() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post('/api/messages/status', {}),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['messaging-status'] });
    },
  });
}

export function useStopMessaging() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete('/api/messages/status'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['messaging-status'] });
    },
  });
}

export function usePrepareMessagingMfa() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post('/api/messages/mfa', { action: 'prepare' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['messaging-status'] });
    },
  });
}

export function useSubmitMessagingMfa() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) =>
      api.post('/api/messages/mfa', { code }).then((r: unknown) => r),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['messaging-status'] });
    },
  });
}

export function useUnreadCount() {
  return useQuery<MessagingStatus & { numUnreadMessages?: number }>({
    queryKey: ['unread-count'],
    queryFn: () => api.get('/api/messages/status'),
    refetchInterval: (query) => query.state.error ? false : 30000,
    retry: 0,
    select: (data) => data,
  });
}

/** When buyers write: the dashboard heatmap's answer, raw times the browser bins by weekday and hour. */
export function useBuyerActivity() {
  return useQuery<BuyerActivityData>({
    queryKey: ['buyer-activity'],
    queryFn: () => api.get('/api/messages/activity'),
    staleTime: 5 * 60 * 1000,
    retry: 0,
  });
}

/** The account's Kleinanzeigen profile for the account card (cached half an hour server-side). */
export function useKaProfile() {
  return useQuery<KaProfileData>({
    queryKey: ['ka-profile'],
    queryFn: () => api.get('/api/messages/profile-summary'),
    staleTime: 15 * 60 * 1000,
    retry: 0,
  });
}

export function useConversations(size = 25) {
  return useInfiniteQuery<ConversationsResponse>({
    queryKey: ['conversations', size],
    queryFn: ({ pageParam = 0 }) => api.get(`/api/messages?page=${pageParam}&size=${size}`),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => {
      const meta = lastPage._meta;
      const nextPage = meta.pageNum + 1;
      return nextPage * meta.pageSize < meta.numFound ? nextPage : undefined;
    },
    retry: false,
    // A busy browser clears by itself: keep trying every 30 s, any other error stops the polling.
    refetchInterval: (query) => query.state.error && !readBlocked(query.state.error) ? false : 30000,
  });
}

export function useConversation(conversationId: string | null) {
  return useQuery<ConversationDetail & { aiSentTexts?: string[]; autoReplyLimit?: { streak: number; unlimited: boolean } }>({
    queryKey: ['conversation', conversationId],
    queryFn: () => api.get(`/api/messages/${conversationId}`),
    enabled: !!conversationId,
    retry: false,
    // A busy browser clears by itself (as in useConversations): keep looking, any other error stops the polling.
    refetchInterval: (query) => query.state.error && !readBlocked(query.state.error) ? false : 15000,
  });
}

export function useResponderStatus() {
  return useQuery<ResponderStatus & { aiAdGen: { adGenerations: number; adImageAnalyses: number } }>({
    queryKey: ['responder-status'],
    queryFn: () => api.get('/api/messages/responder'),
    refetchInterval: 10000,
  });
}

export function useResponderControl() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api.post('/api/messages/responder', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['responder-status'] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
}

export function useSendMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, message }: { conversationId: string; message: string }) =>
      api.post(`/api/messages/${conversationId}`, { message }),
    onMutate: async ({ conversationId, message }) => {
      // Cancel outgoing refetches so they don't overwrite our optimistic update
      await queryClient.cancelQueries({ queryKey: ['conversation', conversationId] });

      const previous = queryClient.getQueryData<ConversationDetail>(['conversation', conversationId]);

      // Optimistically add the message
      if (previous) {
        queryClient.setQueryData<ConversationDetail>(['conversation', conversationId], {
          ...previous,
          messages: [
            ...previous.messages,
            {
              messageId: `optimistic-${Date.now()}`,
              textShort: message,
              boundness: 'OUTBOUND',
              type: 'MESSAGE',
              receivedDate: new Date().toISOString(),
              attachments: [],
            },
          ],
        });
      }

      return { previous };
    },
    onError: (_err, { conversationId }, context) => {
      // Rollback on error
      if (context?.previous) {
        queryClient.setQueryData(['conversation', conversationId], context.previous);
      }
    },
    onSettled: (_data, _err, { conversationId }) => {
      // Refetch to get the real server state
      queryClient.invalidateQueries({ queryKey: ['conversation', conversationId] });
      queryClient.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
}
