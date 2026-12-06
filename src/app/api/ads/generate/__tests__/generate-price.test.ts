// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { Catalog } from '@/types/catalog';
import type * as ConfigModule from '@/lib/yaml/config';
import type * as NormalizeModule from '@/lib/ads/normalize-attributes';
import type { PriceComparisonResult } from '@/types/price-comparison';

const mocks = vi.hoisted(() => ({ price: vi.fn() }));
vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => ({ id: 'u1', workspace: '/tmp/none' }) }));
vi.mock('@/lib/auth/rate-limiter', () => ({ aiLimiter: { check: () => {} } }));
vi.mock('@/lib/messaging/responder', () => ({ trackAdGeneration: () => {} }));
vi.mock('@/lib/ka/price', () => ({ loadPriceComparison: mocks.price }));
vi.mock('@/lib/ads/normalize-attributes', async (importOriginal) => ({
  ...(await importOriginal<typeof NormalizeModule>()),
  loadCatAttrsData: () => catalog,
}));
vi.mock('@/lib/yaml/config', async (importOriginal) => ({
  ...(await importOriginal<typeof ConfigModule>()),
  readMergedConfig: () => ({ ai: { api_key: 'k', base_url: 'https://ai.example.invalid/v1' } }),
}));

import { POST } from '../route';

const catalog = {
  meta: {},
  shared_attributes: {},
  categories: {
    '161/175/kopfhoerer': { category_name: 'Elektronik > Audio > Kopfhörer', group: '', depth: 3, attributes: [], shared: [] },
  },
} as unknown as Catalog;

const guessed = { uvp: 99, market_low: 10, market_high: 20, suggestion: 15, condition_note: 'gebraucht' };

function mockAi(ad: Record<string, unknown>) {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (!String(url).startsWith('https://ai.example.invalid')) return new Response('{}', { status: 404 });
    const content = JSON.parse(String(init?.body)).temperature === 0.7 ? JSON.stringify(ad) : '1';
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
  });
}

async function generate() {
  const res = await POST(new NextRequest('http://localhost/api/ads/generate', { method: 'POST', body: JSON.stringify({ prompt: 'Kopfhörer' }) }));
  return (await res.json() as { ad: Record<string, unknown> }).ad;
}

const ok: PriceComparisonResult = {
  status: 'ok',
  comparison: { recommendedPrice: 42, minTypicalRange: 30, maxTypicalRange: 60, buckets: [{ price: 30, count: 1 }], offers: [] },
};

afterEach(() => { vi.restoreAllMocks(); mocks.price.mockReset(); });

describe('generator price_hint from Kleinanzeigen', () => {
  const base = { title: 'Kopfhörer', description: 'gut', type: 'OFFER', price_type: 'FIXED', price: 40, price_hint: guessed };

  it('replaces the guessed suggestion and market range, keeps the other AI fields', async () => {
    mockAi(base);
    mocks.price.mockResolvedValue(ok);
    const ad = await generate();
    expect(ad.price_hint).toEqual({ uvp: 99, condition_note: 'gebraucht', suggestion: 42, market_low: 30, market_high: 60 });
    expect(mocks.price).toHaveBeenCalledWith('/tmp/none', catalog, expect.objectContaining({ title: 'Kopfhörer', category: '161/175/kopfhoerer' }));
  });

  it('a give-away ad stays without price: the suggestion is not turned into one', async () => {
    mockAi({ ...base, price_type: 'GIVE_AWAY', price: 0 });
    mocks.price.mockResolvedValue(ok);
    const ad = await generate();
    expect(ad.price_type).toBe('GIVE_AWAY');
    expect(ad.price).not.toBe(42);
  });

  it('uses the Kleinanzeigen suggestion as price when the AI gave none', async () => {
    mockAi({ ...base, price: undefined });
    mocks.price.mockResolvedValue(ok);
    expect((await generate()).price).toBe(42);
  });

  it('keeps the AI hint when Kleinanzeigen has no answer', async () => {
    mockAi(base);
    mocks.price.mockResolvedValue({ status: 'no-session' });
    expect((await generate()).price_hint).toEqual(guessed);
  });
});
