// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { NextRequest } from 'next/server';
import type * as ConfigModule from '@/lib/yaml/config';
import type * as BudgetModule from '@/lib/ai/budget';
import type * as NormalizeModule from '@/lib/ads/normalize-attributes';
import sampleCatalog from '@/types/__tests__/fixtures/catalog-sample.json';
import recorded from '@/lib/ka/__tests__/fixtures/category-suggestions-iphone.json';
import { writeSessionFile } from '@/lib/ka/management-api';
import { MAX_AI_IMAGES } from '@/lib/images/formats';
import { ApiError } from '@/lib/security/validation';

const state = vi.hoisted(() => ({ workspace: '', apiKey: 'k', catalog: null as unknown, kaOver: false, aiOver: false, budgetThrows: false }));
vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => ({ id: 'u1', workspace: state.workspace }) }));
vi.mock('@/lib/auth/rate-limiter', () => ({
  aiLimiter: { check: () => { if (state.aiOver) throw new ApiError(429, 'Too many attempts.'); } },
  kaLimiter: { check: () => { if (state.kaOver) throw new ApiError(429, 'Too many attempts.'); } },
}));
vi.mock('@/lib/ai/budget', async (importOriginal) => {
  const original = await importOriginal<typeof BudgetModule>();
  return { ...original, createAiBudget: () => { if (state.budgetThrows) throw new Error('boom'); return original.createAiBudget(); } };
});
vi.mock('@/lib/ads/normalize-attributes', async (importOriginal) => ({
  ...(await importOriginal<typeof NormalizeModule>()),
  loadCatAttrsData: () => state.catalog,
}));
vi.mock('@/lib/yaml/config', async (importOriginal) => ({
  ...(await importOriginal<typeof ConfigModule>()),
  readMergedConfig: () => ({ ai: { api_key: state.apiKey, base_url: 'https://ai.example.invalid/v1', model_vision: 'vision-model' } }),
}));
// No usable browser session: Kleinanzeigen is asked from Node with the saved cookies (the fetch these tests stub).
vi.mock('@/lib/messaging/gateway', () => ({ kaSessionFetch: async () => null }));

import { POST } from '../route';

interface AiBody { model: string; messages: Array<{ content: unknown }> }
const imageParts = (body: AiBody) =>
  body.messages.flatMap((m) => (Array.isArray(m.content) ? (m.content as Array<{ type: string }>) : [])).filter((p) => p.type === 'image_url');

let aiBodies: AiBody[];
beforeEach(() => {
  state.workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'resolve-route-'));
  state.kaOver = false;
  state.aiOver = false;
  state.budgetThrows = false;
  state.apiKey = 'k';
  state.catalog = sampleCatalog;
  aiBodies = [];
  // The AI answers "1" to every list; Kleinanzeigen answers 403 unless a test says otherwise.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (String(url).startsWith('https://ai.example.invalid')) {
      aiBodies.push(JSON.parse(String(init?.body)) as AiBody);
      return new Response(JSON.stringify({ choices: [{ message: { content: '1' } }] }));
    }
    return new Response('{}', { status: 403 });
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(state.workspace, { recursive: true, force: true });
});

const call = (body: Record<string, unknown>) =>
  POST(new NextRequest('http://localhost/api/ads/resolve-category', { method: 'POST', body: JSON.stringify(body) }));
const photo = (i: number) => `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, i]).toString('base64')}`;
const photos = (n: number) => Array.from({ length: n }, (_, i) => photo(i));

describe('POST /api/ads/resolve-category photos', () => {
  it('quick edit passes the ad photos', async () => {
    await call({ title: 'iPhone', images: photos(2) });
    const profile = aiBodies[0];
    expect(profile.model).toBe('vision-model');
    const urls = imageParts(profile).map((p) => (p as unknown as { image_url: { url: string } }).image_url.url);
    expect(urls).toEqual(photos(2));
  });

  it('sends at most MAX_AI_IMAGES photos', async () => {
    await call({ title: 'iPhone', images: photos(MAX_AI_IMAGES) });
    expect(imageParts(aiBodies[0])).toHaveLength(MAX_AI_IMAGES);
    aiBodies.length = 0;
    await call({ title: 'iPhone', images: photos(MAX_AI_IMAGES + 1) });
    expect(aiBodies).toHaveLength(0);
  });

  it('no images keeps the text-only call', async () => {
    await call({ title: 'iPhone', images: [] });
    await call({ title: 'iPhone' });
    expect(aiBodies.length).toBeGreaterThan(0);
    for (const body of aiBodies) {
      expect(body.model).not.toBe('vision-model');
      expect(imageParts(body)).toHaveLength(0);
    }
  });

  it('only data URLs of bounded size are accepted, never file names or paths', async () => {
    const tooBig = `data:image/jpeg;base64,${'A'.repeat(4_000_001)}`;
    for (const bad of ['p0.jpg', '../../secret.jpg', '/etc/passwd', 'https://example.invalid/a.jpg', 'data:text/html;base64,AAAA', tooBig]) {
      await call({ title: 'iPhone', images: [bad] });
    }
    expect(aiBodies).toHaveLength(0);
  });
});

describe('POST /api/ads/resolve-category suggestions', () => {
  it('without AI key the chips still appear and nothing is applied', async () => {
    state.apiKey = '';
    writeSessionFile(state.workspace, 'access_token=x', 1);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(recorded)));
    const res = await call({ title: 'iPhone 13 Pro' });
    expect(await res.json()).toMatchObject({
      category: null,
      special_attributes: {},
      category_source: null,
      ka_status: 'ok',
      ka_suggestions: [{ id: '161/173/apple' }, { id: null }, { id: null }],
    });
    expect(aiBodies).toHaveLength(0);
  });

  it('no session reports no-session instead of chips', async () => {
    state.apiKey = '';
    const data = await (await call({ title: 'iPhone 13 Pro' })).json();
    expect(data).toMatchObject({ ka_status: 'no-session', ka_suggestions: [] });
  });

  it("Kleinanzeigen's leaf is not applied when the AI chooses nothing, the chip is the answer", async () => {
    writeSessionFile(state.workspace, 'access_token=x', 1);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      String(url).startsWith('https://ai.example.invalid')
        ? new Response(JSON.stringify({ choices: [{ message: { content: 'weiß nicht' } }] }))
        : new Response(JSON.stringify(recorded)));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = await (await call({ title: 'iPhone 13 Pro' })).json();
    expect(data).toMatchObject({ category: null, category_source: null, ka_status: 'ok', ka_suggestions: [{ id: '161/173/apple' }, { id: null }, { id: null }] });
  });

  it('over the Kleinanzeigen call limit answers 429 and asks nobody', async () => {
    state.kaOver = true;
    writeSessionFile(state.workspace, 'access_token=x', 1);
    const spy = vi.spyOn(globalThis, 'fetch');
    const res = await call({ title: 'iPhone 13 Pro' });
    expect(res.status).toBe(429);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('POST /api/ads/resolve-category: Kleinanzeigen answers when the AI cannot', () => {
  const kaOnly = (aiAnswer: () => Response | Promise<Response>) => {
    writeSessionFile(state.workspace, 'access_token=x', 1);
    return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      String(url).startsWith('https://ai.example.invalid') ? aiAnswer() : new Response(JSON.stringify(recorded)));
  };
  const chips = { ka_status: 'ok', ka_suggestions: [{ id: '161/173/apple' }, { id: null }, { id: null }] };
  const kaCalls = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter(([url]) => !String(url).startsWith('https://ai.example.invalid')).length;

  // The recorded answer's first suggestion IS a leaf of the catalog: it must still not be applied.
  const nothing = { category: null, category_source: null, special_attributes: {} };

  it('AI server error: chips come back next to ai_error, nothing applied', async () => {
    const spy = kaOnly(() => new Response('{}', { status: 500 }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = await (await call({ title: 'iPhone 13 Pro' })).json();
    expect(data).toMatchObject({ ...nothing, ai_error: 'server', ...chips });
    expect(kaCalls(spy)).toBe(1);
  });

  it('AI network failure: chips come back, nothing applied', async () => {
    kaOnly(() => { throw new TypeError('fetch failed'); });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = await (await call({ title: 'iPhone 13 Pro' })).json();
    expect(data).toMatchObject({ ...nothing, ai_error: 'network', ...chips });
  });

  it('AI timeout: chips come back, nothing applied', async () => {
    kaOnly(() => { throw new DOMException('timed out', 'TimeoutError'); });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = await (await call({ title: 'iPhone 13 Pro' })).json();
    expect(data).toMatchObject({ ...nothing, ai_error: 'timeout', ...chips });
  });

  it('AI rate-limited by the provider: chips come back, nothing applied', async () => {
    kaOnly(() => new Response('{}', { status: 429 }));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const data = await (await call({ title: 'iPhone 13 Pro' })).json();
    expect(data).toMatchObject({ ...nothing, ai_error: 'rate', ...chips });
  });

  it('our own AI limit: no 429, no AI call, one Kleinanzeigen call with its chips', async () => {
    state.aiOver = true;
    const spy = kaOnly(() => new Response(JSON.stringify({ choices: [{ message: { content: '1' } }] })));
    const res = await call({ title: 'iPhone 13 Pro' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ...nothing, ai_error: 'rate', ...chips });
    expect(aiBodies).toHaveLength(0);
    expect(spy.mock.calls.filter(([url]) => String(url).startsWith('https://ai.example.invalid'))).toHaveLength(0);
    expect(kaCalls(spy)).toBe(1);
  });

  it('an unexpected error in the pipeline setup still returns the chips, asked once, nothing applied', async () => {
    state.budgetThrows = true;
    const spy = kaOnly(() => new Response('{}'));
    const data = await (await call({ title: 'iPhone 13 Pro' })).json();
    expect(data).toMatchObject({ ...nothing, ai_error: 'server', ...chips });
    expect(kaCalls(spy)).toBe(1);
  });

  it('Kleinanzeigen failing too leaves nothing extra: no chips, status says why', async () => {
    state.aiOver = true;
    writeSessionFile(state.workspace, 'access_token=x', 1);
    const data = await (await call({ title: 'iPhone 13 Pro' })).json();
    expect(data).toMatchObject({ ka_suggestions: [], ka_status: 'blocked' });
  });

  it('ka_only asks Kleinanzeigen once and never the AI, even with the AI limit used up', async () => {
    state.aiOver = true;
    const spy = kaOnly(() => new Response(JSON.stringify({ choices: [{ message: { content: '1' } }] })));
    const data = await (await call({ title: 'iPhone 13 Pro', ka_only: true })).json();
    expect(data).toMatchObject({ category: null, category_source: null, ai_error: null, ...chips });
    expect(aiBodies).toHaveLength(0);
    expect(kaCalls(spy)).toBe(1);
  });
});
