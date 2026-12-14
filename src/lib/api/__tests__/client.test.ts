import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installMemoryStorage } from '@/lib/pwa/__tests__/push-fakes';
import { api } from '../client';
import type { Mock } from 'vitest';

type FetchMock = Mock<typeof fetch>;

describe('api client public endpoints', () => {
  let fetchMock: FetchMock;

  beforeEach(() => {
    installMemoryStorage(); // no token: the reset flow runs logged out
    fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ valid: true }), { status: 200 })) as unknown as FetchMock;
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the reset-token validation without a session and returns its answer', async () => {
    // The reset flow is opened from an e-mail link by a logged-out user; the client
    // must not force-logout before the request goes out.
    const result = await api.post<{ valid: boolean }>('/api/auth/validate-reset', { token: 'abc' });
    expect(result.valid).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/api/auth/validate-reset');
  });

  it('still logs out without a token on endpoints that need a session', async () => {
    await expect(api.get('/api/ads')).rejects.toThrow('Nicht angemeldet');
    // forceLogout itself fires logout/health requests; none of them is the protected call
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/ads'))).toBe(false);
  });
});
