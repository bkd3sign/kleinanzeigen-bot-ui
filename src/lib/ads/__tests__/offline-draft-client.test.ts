import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installMemoryStorage } from '@/lib/pwa/__tests__/push-fakes';
const mocks = vi.hoisted(() => ({ post: vi.fn(), refresh: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { post: mocks.post }, tryRefreshToken: mocks.refresh }));

import { OFFLINE_DRAFT_ID_KEY, prepareOfflineDraftTakeOver } from '../offline-draft-client';

const ID = '3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const staged = () => (window as unknown as Record<string, unknown>).__aiStagedFiles as File[] | undefined;

const photoResponse = (status = 200) =>
  new Response(status === 200 ? 'jpg-bytes' : 'nope', { status, headers: { 'Content-Type': 'image/jpeg' } });

beforeEach(() => {
  mocks.post.mockReset();
  mocks.refresh.mockReset();
  mocks.post.mockResolvedValue({
    ad_data: { title: 'Fahrrad', price: 80 },
    imageUrls: [`/api/offline-drafts/${ID}/images/0`, `/api/offline-drafts/${ID}/images/1`],
  });
  installMemoryStorage();
  sessionStorage.clear();
  localStorage.setItem('token', 'tok-1');
  delete (window as unknown as Record<string, unknown>).__aiStagedFiles;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('prepareOfflineDraftTakeOver', () => {
  it('hands over prefill data, draft id and the photos as files', async () => {
    const fetchMock = vi.fn(async () => photoResponse());
    vi.stubGlobal('fetch', fetchMock);
    await prepareOfflineDraftTakeOver(ID);

    expect(mocks.post).toHaveBeenCalledWith(`/api/offline-drafts/${ID}`);
    expect(JSON.parse(sessionStorage.getItem('ai_ad_data')!)).toEqual({ title: 'Fahrrad', price: 80 });
    expect(sessionStorage.getItem(OFFLINE_DRAFT_ID_KEY)).toBe(ID);
    expect(staged()?.map((f) => [f.name, f.type])).toEqual([['foto-1.jpg', 'image/jpeg'], ['foto-2.jpg', 'image/jpeg']]);
    // The photo route is Bearer-only: the token goes in the header.
    expect(fetchMock).toHaveBeenCalledWith(`/api/offline-drafts/${ID}/images/0`, { headers: { Authorization: 'Bearer tok-1' } });
  });

  it('renews the token once on 401', async () => {
    mocks.refresh.mockImplementation(async () => { localStorage.setItem('token', 'tok-2'); return 'tok-2'; });
    const fetchMock = vi.fn(async (_url: string, init: { headers: { Authorization: string } }) => photoResponse(init.headers.Authorization === 'Bearer tok-2' ? 200 : 401));
    vi.stubGlobal('fetch', fetchMock);
    await prepareOfflineDraftTakeOver(ID);
    expect(mocks.refresh).toHaveBeenCalled();
    expect(staged()).toHaveLength(2);
  });

  it('a photo that cannot be loaded aborts the hand-over without leaving half of it behind', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => photoResponse(500)));
    await expect(prepareOfflineDraftTakeOver(ID)).rejects.toThrow('Foto 1 konnte nicht geladen werden');
    expect(sessionStorage.getItem('ai_ad_data')).toBeNull();
    expect(sessionStorage.getItem(OFFLINE_DRAFT_ID_KEY)).toBeNull();
    expect(staged()).toBeUndefined();
  });

  it('a draft without photos stages no files', async () => {
    mocks.post.mockResolvedValue({ ad_data: { title: 'Nur Text' }, imageUrls: [] });
    vi.stubGlobal('fetch', vi.fn());
    await prepareOfflineDraftTakeOver(ID);
    expect(staged()).toBeUndefined();
    expect(sessionStorage.getItem(OFFLINE_DRAFT_ID_KEY)).toBe(ID);
  });
});
