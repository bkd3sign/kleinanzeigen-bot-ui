// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { Catalog } from '@/types/catalog';

const mocks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('@/lib/auth/middleware', () => ({
  getCurrentUser: async () => ({ id: 'limit-user', email: 'u@example.com', role: 'user', display_name: 'U', workspace: '/nonexistent-ws' }),
}));
vi.mock('@/lib/ads/normalize-attributes', () => ({ loadCatAttrsData: () => ({ categories: {} } as unknown as Catalog) }));
vi.mock('@/lib/ka/price', () => ({ loadPriceComparison: mocks.load }));

import { POST } from '../route';
import { KA_CALLS_PER_MINUTE } from '@/lib/auth/rate-limiter';

const call = () => POST(new NextRequest('http://localhost/api/ads/price-suggest', {
  method: 'POST',
  body: JSON.stringify({ title: 'Smartphone', category: '161/173/apple' }),
}));

describe('POST /api/ads/price-suggest limit', () => {
  it('normal typing stays below the limit; over it answers 429 and asks Kleinanzeigen nothing', async () => {
    mocks.load.mockResolvedValue({ status: 'no-data' });
    for (let i = 0; i < KA_CALLS_PER_MINUTE; i++) expect((await call()).status).toBe(200);
    expect(mocks.load).toHaveBeenCalledTimes(KA_CALLS_PER_MINUTE);
    const res = await call();
    expect(res.status).toBe(429);
    expect(mocks.load).toHaveBeenCalledTimes(KA_CALLS_PER_MINUTE);
  });
});
