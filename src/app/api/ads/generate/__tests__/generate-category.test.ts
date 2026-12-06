// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import type { Catalog } from '@/types/catalog';
import type * as ConfigModule from '@/lib/yaml/config';
import type * as NormalizeModule from '@/lib/ads/normalize-attributes';
import fs from 'fs';
import os from 'os';
import path from 'path';
import recorded from '@/lib/ka/__tests__/fixtures/category-suggestions-iphone.json';
import { writeSessionFile } from '@/lib/ka/management-api';
import sampleCatalog from '@/types/__tests__/fixtures/catalog-sample.json';

const { workspace } = vi.hoisted(() => ({ workspace: { catalog: null as unknown, dir: '/tmp/none' } }));
vi.mock('@/lib/auth/middleware', () => ({ getCurrentUser: async () => ({ id: 'u1', workspace: workspace.dir }) }));
vi.mock('@/lib/auth/rate-limiter', () => ({ aiLimiter: { check: () => {} } }));
vi.mock('@/lib/messaging/responder', () => ({ trackAdGeneration: () => {} }));
vi.mock('@/lib/ads/normalize-attributes', async (importOriginal) => ({
  ...(await importOriginal<typeof NormalizeModule>()),
  loadCatAttrsData: () => workspace.catalog,
}));
vi.mock('@/lib/yaml/config', async (importOriginal) => ({
  ...(await importOriginal<typeof ConfigModule>()),
  readMergedConfig: () => ({ ai: { api_key: 'k', base_url: 'https://ai.example.invalid/v1' } }),
}));

import { POST } from '../route';
import { AI_DEFAULTS } from '@/lib/yaml/config';

const catalog = {
  meta: {},
  shared_attributes: {},
  categories: {
    '161/175/kopfhoerer': { category_name: 'Elektronik > Audio > Kopfhörer', group: '', depth: 3, attributes: [], shared: [] },
    '161/175/lautsprecher': { category_name: 'Elektronik > Audio > Lautsprecher', group: '', depth: 3, attributes: [], shared: [] },
    '195/203': { category_name: 'Immobilien > Mietwohnungen', group: '', depth: 2, attributes: [], shared: [] },
  },
} as unknown as Catalog;

// Text call answers with its own (wrong) category; the walk answers numbers.
function mockAi(walkAnswers: string[]) {
  const bodies: Array<{ response_format?: unknown }> = [];
  let walk = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (!String(url).startsWith('https://ai.example.invalid')) return new Response('{}', { status: 404 });
    const body = JSON.parse(String(init?.body));
    bodies.push(body);
    const content = body.response_format?.type === 'json_object' && body.temperature === 0.7
      ? JSON.stringify({ title: 'Kopfhörer', description: 'gut', category: '195/203', special_attributes: { x: 'y' } })
      : walkAnswers[walk++] ?? '1';
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  return bodies;
}

function generate(): Promise<Response> {
  return POST(new NextRequest('http://localhost/api/ads/generate', { method: 'POST', body: JSON.stringify({ prompt: 'Kopfhörer' }) }));
}

afterEach(() => vi.restoreAllMocks());

describe('POST /api/ads/generate category', () => {
  it('default prompts leave category and attributes to the resolver', () => {
    for (const prompt of [AI_DEFAULTS.prompt, AI_DEFAULTS.prompt_vision]) {
      expect(prompt).not.toContain('"category"');
      expect(prompt).not.toContain('"special_attributes"');
    }
  });

  it('generator result category comes from the resolver even if the main call returns one', async () => {
    workspace.catalog = catalog;
    mockAi(['1', '1']);
    const res = await generate();
    const data = await res.json() as { ad: { category: string; special_attributes: unknown }; category_source: string; notices: unknown[] };
    expect(data.ad.category).toBe('161/175/kopfhoerer');
    expect(data.ad.special_attributes).toEqual({});
    expect(data.category_source).toBe('ai');
    expect(data.notices).toEqual([]);
  });

  it('applies the category rules to the generated ad: no price in Jobs, offer only for pets', async () => {
    const ruled = {
      meta: {},
      shared_attributes: {},
      category_rules: {
        jobs: { priceConfig: { enabled: false, label: null, priceTypeOptions: [] }, adTypeOfferOnly: false },
        pets: { priceConfig: { enabled: true, label: 'Preis', priceTypeOptions: [{ value: 'FIXED', text: 'Festpreis' }, { value: 'NEGOTIABLE', text: 'VB' }] }, adTypeOfferOnly: true },
      },
      categories: {
        '102/118': { category_name: 'Jobs > Ausbildung', group: '', depth: 2, attributes: [], shared: [], rules: 'jobs' },
        '130/138': { category_name: 'Haustiere > Fische', group: '', depth: 2, attributes: [], shared: [], rules: 'pets' },
      },
    } as unknown as Catalog;
    workspace.catalog = ruled;
    // The text call (temperature 0.7) returns the ad; every category list is answered with "1".
    const text = (ad: Record<string, unknown>) => vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (!String(url).startsWith('https://ai.example.invalid')) return new Response('{}', { status: 404 });
      const content = JSON.parse(String(init?.body)).temperature === 0.7 ? JSON.stringify(ad) : '1';
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    const base = { title: 'Stelle', description: 'gut', type: 'OFFER', price_type: 'FIXED', price: 40 };

    // Walk answers "1" for every list: the first leaf, 102/118.
    text(base);
    const job = await (await generate()).json() as { ad: Record<string, unknown> };
    expect(job.ad).toMatchObject({ category: '102/118', price_type: 'NOT_APPLICABLE' });
    expect(job.ad).not.toHaveProperty('price');

    vi.restoreAllMocks();
    text({ ...base, type: 'WANTED', price_type: 'GIVE_AWAY', price: undefined });
    workspace.catalog = { ...ruled, categories: { '130/138': ruled.categories['130/138'] } } as Catalog;
    const pet = await (await generate()).json() as { ad: Record<string, unknown> };
    expect(pet.ad).toMatchObject({ category: '130/138', type: 'OFFER', price_type: 'NEGOTIABLE' });
  });

  it('tells the user when no category was found', async () => {
    workspace.catalog = catalog;
    mockAi(['1', 'keine Ahnung', 'weiß nicht']);
    const data = await (await generate()).json() as { ad: { category: unknown }; reached_prefix: string; ka_suggestions: unknown[]; ka_status: string; notices: unknown[] };
    expect(data.ad.category).toBeNull();
    expect(data.reached_prefix).toBe('161/175');
    // The editor shows Kleinanzeigen's chips after a generator run; no stored login here.
    expect(data).toMatchObject({ ka_suggestions: [], ka_status: 'no-session' });
    expect(data.notices).toEqual([{ type: 'error', message: 'Kategorie nicht erkannt – bitte wählen' }]);
  });

  // The catalog knows the suggested leaf (161/173/apple): the AI failing must still not apply it.
  async function generateWhenWalkFails(status: number) {
    workspace.catalog = sampleCatalog;
    workspace.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'generate-ka-'));
    try {
      writeSessionFile(workspace.dir, 'access_token=x', 1);
      let kaCalls = 0;
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
        if (!String(url).startsWith('https://ai.example.invalid')) {
          kaCalls++;
          return new Response(JSON.stringify(recorded));
        }
        const body = JSON.parse(String(init?.body));
        return body.temperature === 0.7
          ? new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ title: 'iPhone 13 Pro', description: 'gut' }) } }] }))
          : new Response(JSON.stringify({ error: { message: 'down' } }), { status });
      });
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const data = await (await generate()).json() as {
        ad: { category: unknown }; category_source: unknown; ka_suggestions: Array<{ id: string | null }>; ka_status: string; notices: Array<{ message: string }>;
      };
      return { data, kaCalls };
    } finally {
      fs.rmSync(workspace.dir, { recursive: true, force: true });
      workspace.dir = '/tmp/none';
    }
  }

  it('AI down: chips (one request), nothing applied, no toast next to them', async () => {
    const { data, kaCalls } = await generateWhenWalkFails(500);
    expect(data.ad.category).toBeNull();
    expect(data.category_source).toBeNull();
    expect(data.ka_status).toBe('ok');
    expect(data.ka_suggestions[0].id).toBe('161/173/apple');
    expect(kaCalls).toBe(1);
    expect(data.notices).toEqual([]);
  });

  it('a key or balance problem is still told, next to the chips', async () => {
    const { data } = await generateWhenWalkFails(402);
    expect(data.ad.category).toBeNull();
    expect(data.ka_suggestions.length).toBeGreaterThan(0);
    expect(data.notices).toEqual([{ type: 'error', message: 'KI-Limit oder Guthaben erschöpft – Limit beim Anbieter erhöhen' }]);
  });

  it('shows one German message instead of the provider text when the AI refuses', async () => {
    workspace.catalog = catalog;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ error: { message: 'weekly key limit exceeded' } }), { status: 402 }));
    const res = await generate();
    expect(res.status).toBe(502);
    const data = await res.json() as { detail: string; reason: string };
    expect(data).toEqual({ detail: 'KI-Limit oder Guthaben erschöpft – Limit beim Anbieter erhöhen', reason: 'limit' });
  });

  it('does not send photos to the walk once the provider refused them', async () => {
    workspace.catalog = catalog;
    const bodies: Array<{ messages: Array<{ content: unknown }> }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (!String(url).startsWith('https://ai.example.invalid')) return new Response('{}', { status: 404 });
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      const sendsPhotos = JSON.stringify(body.messages).includes('image_url');
      if (sendsPhotos) return new Response(JSON.stringify({ error: { message: 'blocked due to content policy violation' } }), { status: 502 });
      const content = body.temperature === 0.7 ? JSON.stringify({ title: 'Hemd', description: 'gut' }) : '1';
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    const res = await POST(new NextRequest('http://localhost/api/ads/generate', {
      method: 'POST',
      body: JSON.stringify({ prompt: 'Hemd', images: ['data:image/jpeg;base64,AAA'] }),
    }));
    const data = await res.json() as { ad: { category: string }; notices: Array<{ type: string }> };
    expect(data.ad.category).toBe('161/175/kopfhoerer');
    expect(data.notices).toEqual([{ type: 'info', message: 'Ohne Fotos bestimmt – der KI-Anbieter hat die Fotos abgelehnt' }]);
    // Only the first main call carried photos; the retry, the profile-less walk and the fill did not.
    expect(bodies.filter((b) => JSON.stringify(b.messages).includes('image_url'))).toHaveLength(1);
  });

  it('keeps the ad when the attribute fill answers the JSON literal null', async () => {
    workspace.catalog = {
      meta: {},
      shared_attributes: { condition_s: { options: [{ value: 'ok', text: 'Gut' }, { value: 'new', text: 'Neu' }] } },
      categories: { '210/217/damen': { category_name: 'Auto, Rad & Boot > Räder > Damen', group: '', depth: 3, attributes: [], shared: ['condition_s'] } },
    } as unknown as Catalog;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (!String(url).startsWith('https://ai.example.invalid')) return new Response('{}', { status: 404 });
      const body = JSON.parse(String(init?.body));
      const content = body.temperature === 0.7 ? JSON.stringify({ title: 'Damenrad', description: 'gut' }) : 'null';
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    const res = await generate();
    expect(res.status).toBe(200);
    const data = await res.json() as { ad: { category: string; special_attributes: unknown } };
    expect(data.ad.category).toBe('210/217/damen');
    expect(data.ad.special_attributes).toEqual({});
  });

  it('writes the Zustand line of the description from the condition field (one source)', async () => {
    workspace.catalog = {
      meta: {},
      shared_attributes: { condition_s: { options: [{ value: 'ok', text: 'Gut' }, { value: 'new', text: 'Neu' }] } },
      categories: { '210/217/damen': { category_name: 'Auto, Rad & Boot > Räder > Damen', group: '', depth: 3, attributes: [], shared: ['condition_s'] } },
    } as unknown as Catalog;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (!String(url).startsWith('https://ai.example.invalid')) return new Response('{}', { status: 404 });
      const body = JSON.parse(String(init?.body));
      const content = body.temperature === 0.7
        ? JSON.stringify({ title: 'Damenrad', description: 'Schönes Rad.\nZustand: neuwertig\nAbholung möglich' })
        : '{"condition_s":"ok"}';
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    const data = await (await generate()).json() as { ad: { description: string; special_attributes: Record<string, string> } };
    expect(data.ad.special_attributes.condition_s).toBe('ok');
    expect(data.ad.description).toBe('Schönes Rad.\nZustand: Gut\nAbholung möglich');
  });
});
