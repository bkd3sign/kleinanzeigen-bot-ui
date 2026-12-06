import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ api: { post } }));

import { refreshLiveData } from '../refresh-client';
import { AD_STATS_QUERY_KEY } from '@/hooks/useAdStats';

beforeEach(() => { post.mockReset().mockResolvedValue({ outcome: { status: 'ok', ads: 2 }, last_updated: null, syncing: false, sync_status: 'ok' }); });

describe('refreshLiveData', () => {
  it('posts the refresh and reloads the stats AND the ad list (the sync changes online ids and active flags)', async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const response = await refreshLiveData(client);
    expect(post).toHaveBeenCalledWith('/api/stats/refresh');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: AD_STATS_QUERY_KEY });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['ads'] });
    expect(response.outcome).toEqual({ status: 'ok', ads: 2 });
  });

  it('reloads nothing when the request fails (the caller decides what to say)', async () => {
    post.mockImplementation(() => Promise.reject(new Error('429')));
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    await expect(refreshLiveData(client)).rejects.toThrow('429');
    expect(invalidate).not.toHaveBeenCalled();
  });
});
