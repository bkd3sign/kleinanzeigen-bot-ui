'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { encodeAdFilePath } from '@/lib/ads/paths';
import type { AdListItem, Ad, AdCreate, AdUpdate, AppDraftItem, OfflineDraftItem } from '@/types/ad';
import type { GenerationNotice } from '@/lib/ai/messages';
import type { ResolveResult } from '@/lib/ads/resolve-category-attributes';
import type { RetainedOldAdReminder } from '@/types/bot';

export interface GenerateAdResponse {
  ad: Record<string, unknown>;
  category_source: ResolveResult['category_source'];
  reached_prefix: string | null;
  /** Short keys of required fields the AI left empty (see `ai-ad-hints.ts`). */
  missing_required: ResolveResult['missing_required'];
  /** Kleinanzeigen's category chips for the editor (see `ai-ad-hints.ts`). */
  ka_suggestions: ResolveResult['ka_suggestions'];
  ka_status: ResolveResult['ka_status'];
  /** Toasts for the user: category not found, AI problems, photos left out. */
  notices: GenerationNotice[];
}

interface AdsResponse {
  ads: AdListItem[];
  total: number;
  /** `[Kompatibilität] …` lines for files a legacy shim rewrote during this request. */
  legacy_notes?: string[];
}

export function useAds() {
  return useQuery<AdsResponse>({
    queryKey: ['ads'],
    queryFn: () => api.get('/api/ads'),
    staleTime: 30000,
  });
}

export function useAdByFile(filename: string | null) {
  return useQuery<Ad>({
    queryKey: ['ad-file', filename],
    queryFn: () => api.get(`/api/ads/by-file/${encodeAdFilePath(filename!)}`),
    enabled: !!filename,
    staleTime: 30000,
  });
}

export function useCreateAd() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: AdCreate) => api.post('/api/ads', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ads'] });
    },
  });
}

export function useUpdateAdByFile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ filename, data }: { filename: string; data: AdUpdate }) =>
      api.put(`/api/ads/by-file/${encodeAdFilePath(filename)}`, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ads'] });
    },
  });
}

export function useDeleteAdByFile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (filename: string) => api.delete(`/api/ads/by-file/${encodeAdFilePath(filename)}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ads'] });
    },
  });
}

export function useDuplicateAd() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (filename: string) => api.post(`/api/ads/duplicate/${encodeAdFilePath(filename)}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ads'] });
    },
  });
}

export function useGenerateAd() {
  return useMutation({
    mutationFn: (data: { prompt: string; images?: string[] }) =>
      api.post<GenerateAdResponse>('/api/ads/generate', data),
  });
}

/** Online drafts imported via `download --ads=drafts`; under ['ads'] so job/ads refreshes reload it. */
export function useAppDrafts() {
  return useQuery<{ drafts: AppDraftItem[] }>({
    queryKey: ['ads', 'app-drafts'],
    queryFn: () => api.get('/api/ads/app-drafts'),
    staleTime: 30000,
  });
}

export function useDiscardAppDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (file: string) => api.delete(`/api/ads/app-drafts/${encodeAdFilePath(file)}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ads', 'app-drafts'] });
    },
  });
}

/** Old copies a republish kept online whose replacement is active now; under ['ads'] so every sync and job refresh reloads it. */
export function useRetainedOldAds() {
  return useQuery<{ reminders: RetainedOldAdReminder[] }>({
    queryKey: ['ads', 'retained-old-ads'],
    queryFn: () => api.get('/api/ads/retained-old-ads'),
    staleTime: 60_000,
  });
}

/** Drafts that devices uploaded after offline capture; shown in the same panel as the app drafts. */
export function useOfflineDrafts() {
  return useQuery<{ drafts: OfflineDraftItem[] }>({
    queryKey: ['ads', 'offline-drafts'],
    queryFn: () => api.get('/api/offline-drafts'),
    // Adopting deletes the draft on another page: coming back must not show the old list.
    refetchOnMount: 'always',
    staleTime: 30000,
  });
}

export function useDeleteOfflineDraft() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`/api/offline-drafts/${encodeURIComponent(id)}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ads', 'offline-drafts'] });
    },
  });
}
