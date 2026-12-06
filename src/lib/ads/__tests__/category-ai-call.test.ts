// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Catalog } from '@/types/catalog';
import sampleCatalog from '@/types/__tests__/fixtures/catalog-sample.json';
import { resolveCategoryAndAttributes } from '../resolve-category-attributes';
import { walkCategory } from '../category-walk';
import { MAX_AI_IMAGES } from '@/lib/images/formats';
import { writeSessionFile } from '@/lib/ka/management-api';
import { createAiBudget, type AiBudget } from '@/lib/ai/budget';
import fs from 'fs';
import os from 'os';
import path from 'path';

// No usable browser session: Kleinanzeigen is asked from Node with the saved cookies (the fetch these tests stub).
vi.mock('@/lib/messaging/gateway', () => ({ kaSessionFetch: async () => null }));

type Body = {
  model: string;
  temperature?: number;
  max_tokens?: number;
  response_format?: unknown;
  messages: Array<{ role: string; content: string | Array<{ type: string; text?: string }> }>;
};

function entries(...rows: Array<[string, string]>): Catalog {
  const categories = Object.fromEntries(
    rows.map(([id, name]) => [id, { category_name: name, group: '', depth: id.split('/').length, attributes: [], shared: [] }]),
  );
  return { meta: {}, shared_attributes: {}, categories } as unknown as Catalog;
}

const catalog = entries(
  ['161/173/apple', 'Elektronik > Smartphones > Apple'],
  ['161/173/samsung', 'Elektronik > Smartphones > Samsung'],
  ['161/175/kopfhoerer', 'Elektronik > Audio > Kopfhörer'],
  ['195/203', 'Immobilien > Mietwohnungen'],
);
const cfg = { baseUrl: 'https://ai.example.invalid/v1', apiKey: 'k', model: 'text-model' };
const visionCfg = { ...cfg, visionModel: 'vision-model' };

const bodyText = (body: Body, index = 1): string => {
  const c = body.messages[index].content;
  return typeof c === 'string' ? c : c.find((p) => p.type === 'text')?.text ?? '';
};

// The AI endpoint answers `answer(body, callNumber)`; every other URL (Kleinanzeigen) answers 404.
function mockAi(answer: (body: Body, n: number) => string | Response) {
  const bodies: Body[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    if (!String(url).startsWith(cfg.baseUrl)) return new Response('{}', { status: 404 });
    const body = JSON.parse(String(init?.body)) as Body;
    bodies.push(body);
    const out = answer(body, bodies.length);
    return typeof out === 'string' ? new Response(JSON.stringify({ choices: [{ message: { content: out } }] })) : out;
  });
  return bodies;
}
const sequence = (...answers: string[]) => (_: Body, n: number) => answers[Math.min(n, answers.length) - 1];

afterEach(() => vi.restoreAllMocks());

describe('category walk', () => {
  it('walks area then child and returns the leaf', async () => {
    const bodies = mockAi(sequence('1', '2'));
    const result = await walkCategory({ title: 'Bluetooth Kopfhörer' }, catalog, cfg);
    expect(result).toMatchObject({ category: '161/175/kopfhoerer', source: 'ai' });
    expect(bodies).toHaveLength(2);
    // Each prompt lists only the options of its own level.
    expect(bodyText(bodies[0])).toContain('1. Elektronik\n2. Immobilien');
    expect(bodyText(bodies[0])).not.toContain('Smartphones');
    expect(bodyText(bodies[1])).toContain('Bereits gewählt: Elektronik');
    expect(bodyText(bodies[1])).toContain('1. Smartphones\n2. Audio');
    expect(bodyText(bodies[1])).not.toContain('Immobilien');
  });

  it('never returns an id outside the catalog', async () => {
    mockAi(sequence('99', 'abc'));
    const stuck = await walkCategory({ title: 'x' }, catalog, cfg);
    expect(stuck).toMatchObject({ category: null, source: null, reachedPrefix: null, error: null });
  });

  it('asks once per list again, no more, and chooses nothing when the answer stays no number', async () => {
    const bodies = mockAi(sequence('99', 'abc'));
    expect(await walkCategory({ title: 'x' }, catalog, cfg)).toMatchObject({ category: null });
    expect(bodies).toHaveLength(2);
    expect(bodyText(bodies[1])).toContain('Antworte nur mit einer Zahl von 1 bis 2.');
  });

  it('single option skips the call', async () => {
    const onlyElektronik = entries(['161/173/apple', 'Elektronik > Smartphones > Apple'], ['161/175/kopfhoerer', 'Elektronik > Audio > Kopfhörer']);
    const bodies = mockAi(sequence('1'));
    const result = await walkCategory({ title: 'iPhone' }, onlyElektronik, cfg);
    expect(result.category).toBe('161/173/apple');
    expect(bodies).toHaveLength(1);
    expect(bodyText(bodies[0])).toContain('Bereits gewählt: Elektronik');
  });

  it('sends no token limit, so a model may think before answering', async () => {
    const bodies = mockAi(sequence('1', '2'));
    await walkCategory({ title: 'Bluetooth Kopfhörer' }, catalog, cfg);
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) expect(body).not.toHaveProperty('max_tokens');
  });

  it('logs an empty AI answer instead of silently leaving the category empty', async () => {
    mockAi(() => '');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await walkCategory({ title: 'Bluetooth Kopfhörer' }, catalog, cfg);
    expect(result.category).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('text-model'));
  });

  it('one vision call writes the profile, later steps are text-only', async () => {
    const bodies = mockAi((body) => (body.model === 'vision-model' ? 'Rotes Damenrad, Marke Gazelle' : '1'));
    const photos = ['data:image/jpeg;base64,A', 'data:image/jpeg;base64,B'];
    await walkCategory({ title: 'Rad', images: photos }, catalog, visionCfg);
    const [profile, ...steps] = bodies;
    expect(profile.model).toBe('vision-model');
    expect(typeof profile.messages[1].content).not.toBe('string');
    expect((profile.messages[1].content as Array<{ type: string }>).filter((p) => p.type === 'image_url')).toHaveLength(2);
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      expect(step.model).toBe('text-model');
      expect(typeof step.messages[1].content).toBe('string');
      expect(bodyText(step)).toContain('Artikelprofil aus den Fotos: Rotes Damenrad, Marke Gazelle');
    }
  });

  it('runs on title and description without photos or without a vision model', async () => {
    const bodies = mockAi(sequence('1', '1'));
    await walkCategory({ title: 'Rad', images: ['data:image/jpeg;base64,A'] }, catalog, cfg);
    expect(bodies.every((b) => b.model === 'text-model' && !bodyText(b).includes('Artikelprofil'))).toBe(true);
  });

  it('stops at the reached prefix on answers that are no single valid number', async () => {
    for (const junk of ['0', '7', 'Elektronik', '1 oder 2', '']) {
      vi.restoreAllMocks();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const bodies = mockAi((_, n) => (n === 1 ? '1' : junk));
      const result = await walkCategory({ title: 'x' }, catalog, cfg);
      expect(result, junk).toMatchObject({ category: null, reachedPrefix: '161' });
      // area step + two tries at the second list
      expect(bodies, junk).toHaveLength(3);
    }
  });

  it('never takes more than 6 steps', async () => {
    // Every level offers a way out ("q") and a way deeper ("p"); the deepest leaf is 8 levels down.
    const ids = [Array(8).fill('p').join('/')];
    for (let depth = 7; depth >= 1; depth--) ids.push(`${Array(depth - 1).fill('p').join('/')}${depth > 1 ? '/' : ''}q`);
    const deep = entries(...ids.map((id): [string, string] => [id, id.split('/').map((p, i) => `${p}${i}`).join(' > ')]));
    const bodies = mockAi(sequence('1'));
    const result = await walkCategory({ title: 'x' }, deep, cfg);
    expect(bodies).toHaveLength(6);
    expect(result.category).toBeNull();
  });

  it('tells why the AI could not answer and stops without retrying', async () => {
    const bodies = mockAi(() => new Response(JSON.stringify({ error: { message: 'limit' } }), { status: 402 }));
    const result = await walkCategory({ title: 'x' }, catalog, cfg);
    expect(result).toMatchObject({ category: null, error: 'limit' });
    expect(bodies).toHaveLength(1);
  });

  it('same input gives the same result', async () => {
    const run = async () => {
      vi.restoreAllMocks();
      const bodies = mockAi(sequence('1', '2'));
      const result = await walkCategory({ title: 'Kopfhörer' }, catalog, cfg);
      return { result, bodies };
    };
    const a = await run();
    const b = await run();
    expect(a.result).toEqual(b.result);
    expect(a.bodies).toEqual(b.bodies);
    for (const body of a.bodies) expect(body.temperature).toBe(0);
  });

  describe('inputs', () => {
    it('skips an unreadable photo, logging once', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const bodies = mockAi((body) => (body.model === 'vision-model' ? 'Kopfhörer' : '1'));
      await walkCategory({ title: 'x', images: ['kaputt', 'data:image/jpeg;base64,A'] }, catalog, visionCfg);
      const photoParts = (bodies[0].messages[1].content as Array<{ type: string }>).filter((p) => p.type === 'image_url');
      expect(photoParts).toHaveLength(1);
      expect(warn.mock.calls.filter(([m]) => String(m).includes('unreadable'))).toHaveLength(1);
    });

    it('uses only the first MAX_AI_IMAGES photos', async () => {
      const bodies = mockAi((body) => (body.model === 'vision-model' ? 'Ding' : '1'));
      const photos = Array.from({ length: MAX_AI_IMAGES + 5 }, (_, i) => `data:image/jpeg;base64,P${i}`);
      await walkCategory({ title: 'x', images: photos }, catalog, visionCfg);
      const parts = (bodies[0].messages[1].content as Array<{ type: string; image_url?: { url: string } }>).filter((p) => p.type === 'image_url');
      expect(parts.map((p) => p.image_url?.url)).toEqual(photos.slice(0, MAX_AI_IMAGES));
    });

    it('copes with an empty description, a 10,000-char description, emoji and umlauts', async () => {
      const bodies = mockAi(sequence('1', '1'));
      await walkCategory({ title: 'Äpfel 🍎 größer', description: '' }, catalog, cfg);
      expect(bodyText(bodies[0])).toContain('Artikel: "Äpfel 🍎 größer"');
      expect(bodyText(bodies[0])).toContain('Beschreibung: ""');

      vi.restoreAllMocks();
      const long = mockAi(sequence('1', '1'));
      await walkCategory({ title: 'x', description: 'ä'.repeat(10_000) }, catalog, cfg);
      expect(bodyText(long[0]).length).toBeLessThan(1000);
      expect(bodyText(long[0])).toContain('ä'.repeat(400));
      expect(bodyText(long[0])).not.toContain('ä'.repeat(401));
    });
  });

  it('prompt stays small with the full catalog', async () => {
    // Largest single prompt of a walk over the sample catalog; the real file is swapped in later.
    const bodies = mockAi(sequence('1'));
    await walkCategory({ title: 'iPhone', description: 'x'.repeat(10_000) }, sampleCatalog, cfg);
    expect(bodies.length).toBeGreaterThan(0);
    const largest = Math.max(...bodies.map((b) => b.messages.reduce((n, m) => n + JSON.stringify(m.content).length, 0)));
    expect(largest).toBeLessThan(12_000);
  });
});

describe('resolveCategoryAndAttributes', () => {
  it('result carries its source', async () => {
    mockAi(sequence('1', '2'));
    const result = await resolveCategoryAndAttributes({ title: 'Bluetooth Kopfhörer' }, catalog, cfg);
    expect(result).toMatchObject({
      category: '161/175/kopfhoerer',
      category_source: 'ai',
      reached_prefix: '161/175/kopfhoerer',
      ai_error: null,
    });
  });

  it('failed walk returns the reached prefix', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockAi((_, n) => (n === 1 ? '1' : 'weiß nicht'));
    const result = await resolveCategoryAndAttributes({ title: 'Bluetooth Kopfhörer' }, catalog, cfg);
    expect(result).toEqual({
      category: null,
      special_attributes: {},
      missing_required: [],
      category_source: null,
      reached_prefix: '161',
      ai_error: null,
      ka_suggestions: [],
      ka_status: 'not-asked',
    });
  });

  it('reports a provider problem instead of staying silent', async () => {
    mockAi(() => new Response('{}', { status: 401 }));
    const result = await resolveCategoryAndAttributes({ title: 'Bluetooth Kopfhörer' }, catalog, cfg);
    expect(result).toMatchObject({ category: null, ai_error: 'auth' });
  });
});

describe('attribute fill from images', () => {
  const bike = {
    categories: { '210/217/damen': { category_name: 'Damenräder', attributes: [], shared: ['condition_s', 'art_s'] } },
    shared_attributes: {
      condition_s: { options: [{ value: 'new', text: 'Neu' }, { value: 'like_new', text: 'Sehr Gut' }, { value: 'ok', text: 'Gut' }] },
      art_s: { options: [{ value: 'citybike', text: 'Citybike' }, { value: 'trekking', text: 'Trekkingrad' }] },
    },
  } as unknown as Catalog;
  const bikeVision = { ...cfg, visionModel: 'vision-model' };
  const photos = Array.from({ length: 30 }, (_, i) => `data:image/jpeg;base64,PHOTO${i}`);

  // The only category is a leaf, so the walk needs no call: every AI call is the attribute fill.
  const mockBikeAi = (attrJson: string) => mockAi(() => attrJson);
  const fillCall = (bodies: Body[]) => bodies.find((b) => b.response_format)!;

  it('sends the photos plus the allowed fields of the category to the vision model', async () => {
    const bodies = mockAi((body) => (body.response_format ? '{"condition_s":"like_new","art_s":"citybike"}' : 'Damenrad'));
    const result = await resolveCategoryAndAttributes({ title: 'Damenrad 28 Zoll', images: photos }, bike, bikeVision);
    const call = fillCall(bodies);
    expect(call.model).toBe('vision-model');
    const content = call.messages[1].content as Array<{ type: string }>;
    expect(content.filter((p) => p.type === 'image_url')).toHaveLength(MAX_AI_IMAGES);
    expect(bodyText(call)).toContain('Artikel: Damenrad 28 Zoll');
    expect(bodyText(call)).toContain('condition_s (Zustand): new=Neu | like_new=Sehr Gut | ok=Gut');
    expect(result.special_attributes).toEqual({ condition_s: 'like_new', art_s: 'citybike' });
    expect(call.temperature).toBe(0);
  });

  it('drops invented keys and values outside the allowed options', async () => {
    mockBikeAi('{"condition_s":"fast_neu","art_s":"citybike","farbe_s":"rot"}');
    const result = await resolveCategoryAndAttributes({ title: 'Damenrad 28 Zoll', images: photos }, bike, bikeVision);
    expect(result.special_attributes).toEqual({ art_s: 'citybike' });
  });

  it('stays text-only without photos', async () => {
    const bodies = mockBikeAi('{"condition_s":"ok"}');
    await resolveCategoryAndAttributes({ title: 'Damenrad 28 Zoll' }, bike, bikeVision);
    const call = fillCall(bodies);
    expect(call.model).toBe(cfg.model);
    expect(typeof call.messages[1].content).toBe('string');
  });

  // The generator's vision call already judged the photos: keep its valid attributes, drop invented ones.
  it('keeps valid attributes the generator call derived from the photos', async () => {
    const bodies = mockBikeAi('{"art_s":"trekking"}');
    const result = await resolveCategoryAndAttributes(
      { title: 'Damenrad 28 Zoll', aiAttrs: { condition_s: 'ok', rahmen_s: 'alu' }, images: photos }, bike, bikeVision,
    );
    expect(result.special_attributes).toEqual({ condition_s: 'ok', art_s: 'trekking' });
    expect(bodyText(fillCall(bodies))).not.toContain('condition_s (');
  });

  it('never overwrites user values', async () => {
    // art_s is empty, so the fill runs; the model also answers a different condition_s.
    const bodies = mockBikeAi('{"condition_s":"new","art_s":"trekking"}');
    const result = await resolveCategoryAndAttributes(
      { title: 'Damenrad', aiAttrs: { condition_s: 'ok' } }, bike, bikeVision,
    );
    expect(bodies).toHaveLength(1);
    expect(bodyText(fillCall(bodies))).toContain('art_s (');
    expect(bodyText(fillCall(bodies))).not.toContain('condition_s (');
    expect(result.special_attributes).toEqual({ condition_s: 'ok', art_s: 'trekking' });
  });

  it('sends the photos again without them when the provider blocks them', async () => {
    const bodies = mockAi((body) => (body.messages[1].content instanceof Array
      ? new Response(JSON.stringify({ error: { message: 'Image processing blocked due to content policy violation.' } }), { status: 502 })
      : '{"art_s":"citybike"}'));
    const result = await resolveCategoryAndAttributes({ title: 'Damenrad', images: photos }, bike, bikeVision);
    expect(result.special_attributes).toEqual({ art_s: 'citybike' });
    expect(bodies).toHaveLength(2);
    expect(result.ai_error).toBeNull();
  });

  it('AI only gets the options of the chosen parent value', async () => {
    const consoles = {
      categories: { '161/279': { category_name: 'Konsolen', attributes: [], shared: ['konsolen.art_s', 'konsolen.model_s', 'konsolen.condition_s'] } },
      shared_attributes: {
        'konsolen.art_s': { options: [{ value: 'playstation', text: 'PlayStation' }, { value: 'atari', text: 'Atari' }] },
        'konsolen.condition_s': { options: [{ value: 'new', text: 'Neu' }, { value: 'ok', text: 'Gut' }] },
        'konsolen.model_s': {
          options: [{ value: 'other', text: 'Weitere' }],
          depends_on: [{ key: 'konsolen.art_s', value: 'playstation' }, { key: 'konsolen.art_s', value: 'atari' }],
          options_by: { 'konsolen.art_s': {
            playstation: [{ value: 'ps5', text: 'PS5' }, { value: 'ps4', text: 'PS4' }],
            atari: [{ value: 'atari_2600', text: 'Atari 2600' }],
          } },
        },
      },
    } as unknown as Catalog;
    const bodies = mockAi(() => '{"model_s":"atari_2600","condition_s":"ok"}');
    const result = await resolveCategoryAndAttributes({ title: 'PlayStation 5', aiAttrs: { art_s: 'playstation' } }, consoles, cfg);
    const prompt = bodyText(fillCall(bodies));
    expect(prompt).toContain('model_s (Modell): ps5=PS5 | ps4=PS4');
    expect(prompt).not.toContain('atari_2600');
    // an option of another parent value is not accepted either
    expect(result.special_attributes).toEqual({ art_s: 'playstation', condition_s: 'ok' });
  });

  it('parent before child: the second call gets only the options of the chosen parent value', async () => {
    const consoles = {
      categories: { '161/279': { category_name: 'Konsolen', attributes: [], shared: ['konsolen.art_s', 'konsolen.model_s'] } },
      shared_attributes: {
        'konsolen.art_s': { options: [{ value: 'playstation', text: 'PlayStation' }, { value: 'atari', text: 'Atari' }] },
        'konsolen.model_s': {
          depends_on: [{ key: 'konsolen.art_s', value: 'playstation' }, { key: 'konsolen.art_s', value: 'atari' }],
          options_by: { 'konsolen.art_s': {
            playstation: [{ value: 'ps5', text: 'PS5' }],
            atari: [{ value: 'atari_2600', text: 'Atari 2600' }],
          } },
        },
      },
    } as unknown as Catalog;
    // the first answer names the child too: it was not listed, so it does not count
    const bodies = mockAi(sequence('{"art_s":"playstation","model_s":"atari_2600"}', '{"model_s":"ps5"}'));
    const result = await resolveCategoryAndAttributes({ title: 'Konsole' }, consoles, cfg);
    expect(bodies).toHaveLength(2);
    expect(bodyText(bodies[0])).toContain('art_s (');
    expect(bodyText(bodies[0])).not.toContain('model_s');
    expect(bodyText(bodies[1])).toContain('model_s (Modell): ps5=PS5');
    expect(bodyText(bodies[1])).not.toContain('art_s (');
    expect(bodyText(bodies[1])).not.toContain('atari_2600');
    expect(result.special_attributes).toEqual({ art_s: 'playstation', model_s: 'ps5' });
  });

  it('no second call when no child is visible', async () => {
    const bodies = mockAi(() => '{"art_s":"atari"}');
    const consoles = {
      categories: { '161/279': { category_name: 'Konsolen', attributes: [], shared: ['konsolen.art_s', 'konsolen.model_s'] } },
      shared_attributes: {
        'konsolen.art_s': { options: [{ value: 'playstation', text: 'PlayStation' }, { value: 'atari', text: 'Atari' }] },
        'konsolen.model_s': {
          depends_on: [{ key: 'konsolen.art_s', value: 'playstation' }],
          options_by: { 'konsolen.art_s': { playstation: [{ value: 'ps5', text: 'PS5' }] } },
        },
      },
    } as unknown as Catalog;
    const result = await resolveCategoryAndAttributes({ title: 'Konsole' }, consoles, cfg);
    expect(bodies).toHaveLength(1);
    expect(result.special_attributes).toEqual({ art_s: 'atari' });
  });

  it('keeps the category and names the problem when the fill fails', async () => {
    mockAi(() => new Response('{}', { status: 402 }));
    const result = await resolveCategoryAndAttributes({ title: 'Damenrad' }, bike, bikeVision);
    expect(result).toMatchObject({ category: '210/217/damen', special_attributes: {}, ai_error: 'limit' });
  });

  describe('answer shapes', () => {
    const shapes: Array<[string, string, Record<string, string>]> = [
      ['JSON in a code fence', '```json\n{"condition_s":"ok","art_s":"citybike"}\n```', { condition_s: 'ok', art_s: 'citybike' }],
      ['prose around JSON', 'Gern! {"art_s":"trekking"} Viel Erfolg.', { art_s: 'trekking' }],
      ['a JSON array (its first object is read)', '[{"art_s":"citybike"}]', { art_s: 'citybike' }],
      ['a JSON array of strings', '["citybike","ok"]', {}],
      ['nested objects', '{"data":{"art_s":"citybike"},"condition_s":{"value":"ok"}}', {}],
      ['the JSON literal null', 'null', {}],
      ['a number', '42', {}],
      ['null values', '{"condition_s":null,"art_s":"citybike"}', { art_s: 'citybike' }],
      ['numbers as text with units', '{"condition_s":"65,5 m²","art_s":"1.500 km"}', {}],
      ['wrong case', '{"condition_s":"LIKE_NEW","art_s":"CityBike"}', { condition_s: 'like_new', art_s: 'citybike' }],
      ['values outside the options and invented keys', '{"condition_s":"fast_neu","title":"x","color":"rot","dimensions":"1x2"}', {}],
      ['an empty string', '', {}],
      ['plain prose', 'Das kann ich leider nicht sagen.', {}],
    ];
    for (const [name, answer, expected] of shapes) {
      it(`applies only valid values for ${name}`, async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        mockBikeAi(answer);
        const result = await resolveCategoryAndAttributes({ title: 'Damenrad 28 Zoll' }, bike, bikeVision);
        expect(result.category).toBe('210/217/damen');
        expect(result.special_attributes).toEqual(expected);
      });
    }
  });

  describe('inputs', () => {
    it('skips an unreadable photo, logging once', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const bodies = mockBikeAi('{}');
      await resolveCategoryAndAttributes({ title: 'Damenrad', images: ['kaputt', 'data:image/jpeg;base64,A'] }, bike, bikeVision);
      const parts = fillCall(bodies).messages[1].content as Array<{ type: string }>;
      expect(parts.filter((p) => p.type === 'image_url')).toHaveLength(1);
      expect(warn.mock.calls.filter(([m]) => String(m).includes('unreadable'))).toHaveLength(1);
    });

    it('uses only the first MAX_AI_IMAGES photos', async () => {
      const bodies = mockBikeAi('{}');
      await resolveCategoryAndAttributes({ title: 'Damenrad', images: photos }, bike, bikeVision);
      const parts = fillCall(bodies).messages[1].content as Array<{ type: string; image_url?: { url: string } }>;
      expect(parts.filter((p) => p.type === 'image_url').map((p) => p.image_url?.url)).toEqual(photos.slice(0, MAX_AI_IMAGES));
    });

    it('goes text-only when no photo is readable', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const bodies = mockBikeAi('{}');
      await resolveCategoryAndAttributes({ title: 'Damenrad', images: ['kaputt'] }, bike, bikeVision);
      expect(fillCall(bodies).model).toBe('text-model');
      expect(typeof fillCall(bodies).messages[1].content).toBe('string');
    });

    it('cuts a 10,000-char description and keeps emoji and umlauts', async () => {
      const bodies = mockBikeAi('{}');
      await resolveCategoryAndAttributes({ title: 'Äpfel 🍎 größer', description: 'ä'.repeat(10_000) }, bike, bikeVision);
      const text = bodyText(fillCall(bodies));
      expect(text).toContain('Artikel: Äpfel 🍎 größer');
      expect(text).toContain('ä'.repeat(400));
      expect(text).not.toContain('ä'.repeat(401));
    });

    it('copes with an empty description', async () => {
      const bodies = mockBikeAi('{}');
      await resolveCategoryAndAttributes({ title: 'Damenrad', description: '' }, bike, bikeVision);
      expect(bodyText(fillCall(bodies))).toContain('Beschreibung: \n');
    });
  });
});

describe('Kleinanzeigen suggestion next to the walk', () => {
  it('keeps the AI error and chooses nothing: no Kleinanzeigen leaf takes over', async () => {
    mockAi(() => new Response('{}', { status: 402 }));
    const result = await walkCategory({ title: 'x' }, catalog, cfg);
    expect(result).toEqual({ category: null, source: null, reachedPrefix: null, error: 'limit' });
  });

  it('asks Kleinanzeigen while the walk runs, not before it', async () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-parallel-'));
    try {
      writeSessionFile(ws, 'access_token=x', 1);
      const aiStarted = Promise.withResolvers<void>();
      const events: string[] = [];
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        if (String(url).startsWith(cfg.baseUrl)) {
          events.push('ai');
          aiStarted.resolve();
          return new Response(JSON.stringify({ choices: [{ message: { content: '1' } }] }));
        }
        events.push('ka-start');
        await aiStarted.promise; // sequential code would wait here forever
        events.push('ka-end');
        return new Response(JSON.stringify([null]));
      });
      const result = await resolveCategoryAndAttributes({ title: 'Kopfhörer', workspace: ws }, catalog, cfg);
      // Sequential code would deadlock above; in parallel the AI answers while the Kleinanzeigen request waits.
      expect(events.indexOf('ka-start')).toBeGreaterThanOrEqual(0);
      expect(events.indexOf('ai')).toBeLessThan(events.indexOf('ka-end'));
      expect(result.ka_status).toBe('ok');
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  });
});

describe('Kleinanzeigen chips survive a broken AI step', () => {
  it('an unexpected error in the AI steps still returns the chips and the one Kleinanzeigen answer', async () => {
    const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'ka-survive-'));
    try {
      writeSessionFile(ws, 'access_token=x', 1);
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify([null])));
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const broken = new Proxy({}, { get() { throw new Error('boom'); } }) as AiBudget;
      const result = await resolveCategoryAndAttributes({ title: 'Kopfhörer', workspace: ws, budget: broken }, catalog, cfg);
      expect(result).toMatchObject({ category: null, ai_error: 'server', ka_status: 'ok' });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      fs.rmSync(ws, { recursive: true, force: true });
    }
  });
});

describe('request budget', () => {
  it('starts no AI call once the budget is spent and says why the category is missing', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const result = await resolveCategoryAndAttributes({ title: 'Bluetooth Kopfhörer', images: ['data:image/jpeg;base64,A'], budget: createAiBudget(0) }, catalog, visionCfg);
    expect(spy).not.toHaveBeenCalled();
    expect(result).toMatchObject({ category: null, ai_error: 'timeout' });
  });

  it('hands the same budget to every call of the walk', async () => {
    // The first call uses up the budget; the second must not start.
    const budget = createAiBudget();
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      (budget as { deadline: number }).deadline = 0;
      return new Response(JSON.stringify({ choices: [{ message: { content: '1' } }] }));
    });
    const result = await walkCategory({ title: 'x', budget }, catalog, cfg);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(result.error).toBe('timeout');
  });
});
