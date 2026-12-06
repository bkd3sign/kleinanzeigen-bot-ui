import { api, tryRefreshToken } from '@/lib/api/client';
import { AI_AD_HINTS_KEY } from '@/lib/ads/ai-ad-hints';

/** sessionStorage key: the offline draft /ads/new deletes after the ad and all its photos were saved. */
export const OFFLINE_DRAFT_ID_KEY = 'offline_draft_id';

interface TakeOverAnswer {
  ad_data: Record<string, unknown>;
  imageUrls: string[];
}

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif' };

async function fetchWithBearer(url: string): Promise<Response> {
  const send = () => fetch(url, { headers: { Authorization: `Bearer ${localStorage.getItem('token') ?? ''}` } });
  const first = await send();
  if (first.status !== 401) return first;
  return (await tryRefreshToken()) ? send() : first;
}

async function fetchPhoto(url: string, index: number): Promise<File> {
  const res = await fetchWithBearer(url);
  if (!res.ok) throw new Error(`Foto ${index + 1} konnte nicht geladen werden`);
  const blob = await res.blob();
  return new File([blob], `foto-${index + 1}.${EXTENSIONS[blob.type] ?? 'jpg'}`, { type: blob.type || 'image/jpeg' });
}

/**
 * Same hand-over as taking over an app draft: prefill data in sessionStorage, the photos (fetched as files) in
 * `window.__aiStagedFiles`, which /ads/new reads once. The draft id travels along so the page can delete it after saving.
 * `partial`: take it over with the photos that arrived, although some are missing.
 */
export async function prepareOfflineDraftTakeOver(id: string, { partial = false }: { partial?: boolean } = {}): Promise<void> {
  const { ad_data, imageUrls } = await api.post<TakeOverAnswer>(`/api/offline-drafts/${encodeURIComponent(id)}${partial ? '?partial=1' : ''}`);
  const files = await Promise.all(imageUrls.map(fetchPhoto));
  sessionStorage.setItem('ai_ad_data', JSON.stringify(ad_data));
  sessionStorage.removeItem(AI_AD_HINTS_KEY); // hints belong to a generator hand-over only
  sessionStorage.setItem(OFFLINE_DRAFT_ID_KEY, id);
  const staged = window as unknown as Record<string, unknown>;
  if (files.length > 0) staged.__aiStagedFiles = files;
  else delete staged.__aiStagedFiles;
}
