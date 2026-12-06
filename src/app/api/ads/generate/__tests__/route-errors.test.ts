import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { ApiError } from '@/lib/security/validation';

const { auth, limiter } = vi.hoisted(() => ({
  auth: { error: null as Error | null },
  limiter: { error: null as Error | null },
}));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => {
    if (auth.error) throw auth.error;
    return { id: 'u1', workspace: '/tmp/none' };
  },
}));
vi.mock('@/lib/auth/rate-limiter', () => ({
  aiLimiter: { check: () => { if (limiter.error) throw limiter.error; } },
}));

import { POST } from '../route';

function call(): Promise<Response> {
  return POST(new NextRequest('http://localhost/api/ads/generate', { method: 'POST', body: '{}' }));
}

describe('POST /api/ads/generate error mapping', () => {
  it('maps an auth ApiError to its 401 status', async () => {
    auth.error = new ApiError(401, 'Not authenticated');
    limiter.error = null;
    const res = await call();
    expect(res.status).toBe(401);
    expect(((await res.json()) as { detail: string }).detail).toBe('Not authenticated');
  });

  it('maps a rate-limit ApiError to 429', async () => {
    auth.error = null;
    limiter.error = new ApiError(429, 'Too many requests');
    const res = await call();
    expect(res.status).toBe(429);
  });

  it('answers an unexpected error with a fixed text and keeps paths out of the response', async () => {
    auth.error = null;
    limiter.error = new Error("ENOENT: no such file or directory, open '/workspace/users/u1/ads/a/photo.jpg'", {
      cause: new Error('EACCES /workspace/users/u1'),
    });
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await call();
    const { detail } = (await res.json()) as { detail: string };
    expect(res.status).toBe(500);
    expect(detail).toBe('KI-Erstellung fehlgeschlagen. Details stehen im Server-Log.');
    expect(errorLog).toHaveBeenCalled();
    errorLog.mockRestore();
  });
});
