// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { ApiError } from '@/lib/security/validation';

const { auth } = vi.hoisted(() => ({ auth: { ok: true } }));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => {
    if (!auth.ok) throw new ApiError(401, 'Authentication required');
    return { id: 'u1', email: 'u1@example.com', role: 'user', display_name: 'U1', workspace: '/nonexistent-ws' };
  },
}));

import { POST } from '../route';

const request = (body: unknown) => new NextRequest('http://localhost/api/ads/price-suggest', {
  method: 'POST',
  body: JSON.stringify(body),
});

afterEach(() => { vi.restoreAllMocks(); auth.ok = true; });

describe('POST /api/ads/price-suggest', () => {
  // The route proxies Kleinanzeigen: anonymous callers must not use the server for that.
  it('rejects unauthenticated requests before contacting Kleinanzeigen', async () => {
    auth.ok = false;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const res = await POST(request({ title: 'Smartphone', category: '161/173/apple' }));
    expect(res.status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('answers without a Kleinanzeigen session with the status, never an error', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const res = await POST(request({ title: 'Smartphone', category: '161/173/apple' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'no-session' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('invalid input is not asked', async () => {
    const res = await POST(request({ title: 5 }));
    expect(await res.json()).toEqual({ status: 'not-asked' });
  });
});
