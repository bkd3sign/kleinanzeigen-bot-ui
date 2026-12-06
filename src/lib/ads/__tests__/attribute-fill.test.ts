// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Catalog, CatalogOption } from '@/types/catalog';
import { fillAttributes, SYSTEM_FULL, SYSTEM_REQUIRED } from '../attribute-fill';
import { fallbackOption, matchBrand, normalizeAnswer, normalizeAttributes, pinnedAttributes, storedOptionValue } from '../attribute-answers';
import { resolveAttributes, shortKey, visibleAttributes, type ResolvedAttribute } from '../category-attributes';
import { createAiBudget } from '@/lib/ai/budget';

type Body = { model: string; temperature?: number; response_format?: unknown; messages: Array<{ role: string; content: string | Array<{ type: string; text?: string }> }> };

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
const attrsOf = (id: string, source: Catalog = catalog) => resolveAttributes(source.categories[id], source.shared_attributes, id);
const cfg = { baseUrl: 'https://ai.example.invalid/v1', apiKey: 'k', model: 'text-model', visionModel: 'vision-model' };

const promptOf = (body: Body): string => {
  const c = body.messages[1].content;
  return typeof c === 'string' ? c : c.find((p) => p.type === 'text')?.text ?? '';
};

function mockAi(...answers: Array<string | Response>) {
  const bodies: Body[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)) as Body);
    const out = answers[Math.min(bodies.length, answers.length) - 1];
    return typeof out === 'string' ? new Response(JSON.stringify({ choices: [{ message: { content: out } }] })) : out;
  });
  return bodies;
}

vi.setConfig({ testTimeout: 20_000 });

afterEach(() => vi.restoreAllMocks());

describe('numbers', () => {
  const flat = attrsOf('195/203');

  it('numbers only when stated: area and rooms from the text, nothing estimated', async () => {
    const bodies = mockAi('{"qm_d":"65,5","zimmer_d":3}');
    const filled = await fillAttributes({ title: 'Wohnung', description: '65,5 m², 3 Zimmer' }, flat, {}, cfg);
    expect(filled.values).toMatchObject({ qm_d: '65.5', zimmer_d: '3' });
    expect(filled.missingRequired).toEqual([]);
    expect(promptOf(bodies[0])).toContain('qm_d (Wohnfläche, Dezimalzahl, Einheit m²): nur wenn im Text genannt');
  });

  it('no area in the text: the field stays empty and is reported, an estimate is dropped', async () => {
    mockAi('{"qm_d":"ca. 70 m²","zimmer_d":"etwa 3"}');
    const filled = await fillAttributes({ title: 'Wohnung', description: 'schön, zentral' }, flat, {}, cfg);
    expect(filled.values).toEqual({});
    expect(filled.missingRequired).toEqual(['qm_d', 'zimmer_d']);
  });

  it('numbers carry their unit in the prompt', async () => {
    const bodies = mockAi('{}');
    await fillAttributes({ title: '3er' }, attrsOf('210/216/bmw/3er'), {}, cfg);
    expect(promptOf(bodies[0])).toContain('km_i (Kilometerstand, ganze Zahl, Einheit km)');
  });

  it('month and year parts are offered and read', async () => {
    const bodies = mockAi('{"ezm_i":"5","ez_i":2015,"km_i":"120.000","tuevy_i":"2027","tuevm_i":"Mai"}');
    const filled = await fillAttributes({ title: 'BMW 320d', description: 'EZ 05/2015' }, attrsOf('210/216/bmw/3er'), {}, cfg);
    const prompt = promptOf(bodies[0]);
    expect(prompt).toContain('ezm_i (Erstzulassungsmonat): 1=Januar | 2=Februar');
    expect(prompt).toContain('ez_i (Erstzulassungsjahr, ganze Zahl, vierstellig): nur wenn im Text genannt');
    expect(filled.values).toMatchObject({ ezm_i: '5', ez_i: '2015', km_i: '120000', tuevy_i: '2027', tuevm_i: '5' });
  });

  it('a bad year and a decimal for an integer field are dropped', async () => {
    mockAi('{"ez_i":"bald","km_i":"120000,5"}');
    const filled = await fillAttributes({ title: 'BMW' }, attrsOf('210/216/bmw/3er'), {}, cfg);
    expect(filled.values.ez_i).toBeUndefined();
    expect(filled.values.km_i).toBeUndefined();
  });

  it('field kind comes from the catalog, not from a key suffix', async () => {
    const bodies = mockAi('{}');
    await fillAttributes({ title: 'Wohnung' }, flat, {}, cfg);
    const prompt = promptOf(bodies[0]);
    expect(prompt).toContain('verfuegbarm_i (Verfügbar ab Monat): 1=Januar');
    expect(prompt).toContain('verfuegbary_i (Verfügbar ab Jahr): 2026=2026');
    const source = readFileSync('src/lib/ads/resolve-category-attributes.ts', 'utf8');
    expect(source).not.toContain('verfuegbar');
    expect(source).not.toContain('isNumericKey');
  });

  // One parser: the form's sanitizeNumberInput. Strict shape first (no text, no estimate).
  describe('number answers use the form parser', () => {
    const car = attrsOf('210/216/bmw/3er');
    const km = (raw: unknown) => normalizeAttributes({ km_i: raw }, car).km_i;
    const ps = (raw: unknown) => normalizeAttributes({ power_i: raw }, car).power_i;
    const qm = (raw: unknown) => normalizeAttributes({ qm_d: raw }, flat).qm_d;

    it.each([
      ['5,0', '5'], ['120000,00', '120000'], ['120.000', '120000'], ['120000', '120000'], [120000, '120000'],
    ])('integer %j -> %s', (raw, expected) => {
      expect(km(raw)).toBe(expected);
    });

    it('an integer with a unit and a German zero fraction keeps its size', () => {
      expect(ps('150,0 PS')).toBe('150');
      expect(km('120.000 km')).toBe('120000');
    });

    it.each(['120000,5', '65.5', '0.500', '007', 'ca. 5', '5e3', '1,2,3'])('integer %j is dropped', (raw) => {
      expect(km(raw)).toBeUndefined();
    });

    it.each([[65.5, '65.5'], ['65,5', '65.5'], ['0.500', '0.5'], ['1.200', '1200'], ['65.5', '65.5']])('decimal %j -> %s', (raw, expected) => {
      expect(qm(raw)).toBe(expected);
    });

    it.each([1e21, 1e-7, '1e5', 'NaN', -1, Infinity])('exponent notation and non-numbers are dropped: %j', (raw) => {
      expect(km(raw)).toBeUndefined();
      expect(qm(raw)).toBeUndefined();
    });
  });

  it('a month-year part that is already set is neither listed nor overwritten', async () => {
    const bodies = mockAi('{"ezm_i":"1","ez_i":"2001","km_i":"5"}');
    const filled = await fillAttributes({ title: 'BMW' }, attrsOf('210/216/bmw/3er'), { ezm_i: '5' }, cfg);
    expect(promptOf(bodies[0])).not.toContain('ezm_i');
    expect(promptOf(bodies[0])).toContain('ez_i (');
    expect(filled.values).toMatchObject({ ezm_i: '5', ez_i: '2001' });
  });

  it('refuses what the form refuses: a dot and a comma in one number', () => {
    const area = attrsOf('195/203').find((a) => shortKey(a.key) === 'qm_d')!;
    expect(normalizeAnswer(area, 'main', '1.5,3')).toBeNull();
    expect(normalizeAnswer(area, 'main', '1.500,5')).toBe('1500.5');
    expect(normalizeAnswer(area, 'main', '65,5')).toBe('65.5');
  });
});

describe('pinned fields', () => {
  it('category pins brand and model and does not ask for them', async () => {
    expect(pinnedAttributes(attrsOf('210/216/bmw/3er'))).toEqual({ marke_s: 'BMW', model_s: '3er' });
    expect(pinnedAttributes(attrsOf('161/173/apple'))).toEqual({ art_s: 'apple' });
    expect(pinnedAttributes(attrsOf('161/173/samsung_handy'))).toEqual({ art_s: 'samsung_handy' });
    expect(pinnedAttributes(attrsOf('210/216'))).toEqual({});

    const bodies = mockAi('{"marke_s":"Audi","model_s":"A4"}');
    const filled = await fillAttributes({ title: 'BMW 320d' }, attrsOf('210/216/bmw/3er'), {}, cfg);
    expect(filled.values).toMatchObject({ marke_s: 'BMW', model_s: '3er' });
    expect(promptOf(bodies[0])).not.toContain('marke_s');
    expect(promptOf(bodies[0])).not.toContain('model_s');
  });

  it('pinned values win over values the caller brought', async () => {
    mockAi('{}');
    const filled = await fillAttributes({ title: 'Handy' }, attrsOf('161/173/apple'), { art_s: 'samsung_handy' }, cfg);
    expect(filled.values.art_s).toBe('apple');
  });
});

describe('matchBrand', () => {
  const brands: CatalogOption[] = [
    { value: 'adidas', text: 'adidas' },
    { value: 'levis', text: "Levi's" },
    { value: 'petrol', text: 'Petrol' },
    { value: 'street', text: 'Street' },
    { value: 'sonstige_marken', text: 'Sonstige' },
  ];

  it.each([
    ['adidas', 'adidas'],
    ['Adidas Originals', 'adidas'],
    ["Levi's Strauss & Co.", "Levi's"],
    ["Levi’s", "Levi's"],
    ['Petrol Industries', 'Petrol'],
    ['street', 'Street'],
  ])('%s → %s', (text, expected) => {
    expect(matchBrand(text, brands)).toBe(expected);
  });

  it('never matches a part of the name: Street Level is not Street', () => {
    expect(matchBrand('Street Level', brands)).toBe('Sonstige');
    expect(matchBrand('Street Level', brands.filter((o) => o.value !== 'sonstige_marken'))).toBeNull();
  });

  it('an unknown brand ends on the field\'s Sonstige option, never on free text', () => {
    expect(matchBrand('Gucci', brands)).toBe('Sonstige');
    expect(matchBrand('   ', brands)).toBeNull();
    expect(matchBrand('Gucci', [{ value: 'a', text: 'A' }])).toBeNull();
  });
});

describe('fill prompt', () => {
  const bademode = attrsOf('153/154/bademode');
  const brandOptions = catalog.shared_attributes['kleidung_damen.brand_s'].options!;

  it('brand as free text: no option list, under 4,000 characters, matched locally', async () => {
    const bodies = mockAi('{"brand_s":"Adidas Originals","color_s":"blau"}');
    const filled = await fillAttributes({ title: 'adidas Badeanzug', description: 'blau, Größe M' }, bademode, {}, cfg);
    const prompt = promptOf(bodies[0]);
    expect(prompt).toContain('brand_s (Marke): Markenname als freier Text');
    expect(prompt).not.toContain('Abercrombie');
    expect(prompt.length + SYSTEM_FULL.length).toBeLessThan(4000);
    const adidas = brandOptions.find((o) => o.value === 'adidas')!;
    expect(filled.values.brand_s).toBe(storedOptionValue('brand_s', adidas));
  });

  it('an unknown brand text ends on Sonstige', async () => {
    mockAi('{"brand_s":"Street Level"}');
    const filled = await fillAttributes({ title: 'Badeanzug' }, bademode, {}, cfg);
    const other = fallbackOption(brandOptions)!;
    expect(filled.values.brand_s).toBe(other.text);
  });

  it('derived fields are not sent and never overwritten', async () => {
    const bodies = mockAi('{"versand_s":"ja","color_s":"blau"}');
    const filled = await fillAttributes({ title: 'Badeanzug' }, bademode, {}, cfg);
    expect(promptOf(bodies[0])).not.toContain('versand_s');
    expect(filled.values.versand_s).toBeUndefined();
  });

  it('one call with photos on the vision model, temperature 0, JSON mode, listed keys only', async () => {
    const bodies = mockAi('{"color_s":"blau","title":"x","farbe":"blau"}');
    const filled = await fillAttributes({ title: 'Badeanzug', images: ['data:image/jpeg;base64,AA'] }, bademode, {}, cfg);
    expect(bodies[0].model).toBe('vision-model');
    expect(bodies[0].temperature).toBe(0);
    expect(bodies[0].response_format).toEqual({ type: 'json_object' });
    expect(bodies[0].messages[0].content).toBe(SYSTEM_FULL);
    expect(Object.keys(filled.values)).toContain('color_s');
    expect(filled.values).not.toHaveProperty('title');
    expect(filled.values).not.toHaveProperty('farbe');
  });

  it('optional fields are filled from text, title and photos; booleans only true, never mass false', async () => {
    const bodies = mockAi('{"aussenfarbe_s":"blau","fuel_s":"diesel","trailer_coupling_b":true,"abs_b":false,"navi_b":"ja","sunroof_b":"true"}');
    const filled = await fillAttributes({ title: 'BMW 320d blau' }, attrsOf('210/216/bmw/3er'), {}, cfg);
    expect(promptOf(bodies[0])).toContain('trailer_coupling_b (Anhängerkupplung): true – nur wenn eindeutig vorhanden, sonst weglassen');
    expect(filled.values).toMatchObject({ aussenfarbe_s: 'blau', fuel_s: 'diesel', trailer_coupling_b: 'true', sunroof_b: 'true' });
    expect(filled.values).not.toHaveProperty('abs_b');
    expect(filled.values).not.toHaveProperty('navi_b');
  });

  it('condition rule is in the system prompt and its levels are the catalog values', async () => {
    expect(SYSTEM_FULL).toContain('„Neu“ nur wenn unbenutzt mit Etikett oder versiegelt');
    expect(SYSTEM_FULL).toContain('auch wenn der Text „neuwertig“ sagt');
    expect(SYSTEM_FULL).toContain('deutliche Schäden → „In Ordnung“, defekt → „Defekt“');
    const bodies = mockAi('{"condition_s":"alright"}');
    const filled = await fillAttributes({ title: 'Konsole', description: 'Display gesprungen' }, attrsOf('161/279'), {}, cfg);
    expect(promptOf(bodies[0])).toContain('condition_s (Zustand): new=Neu | like_new=Sehr Gut | ok=Gut | alright=In Ordnung');
    expect(filled.values.condition_s).toBe('alright');
  });
});

describe('required fields', () => {
  const required = {
    categories: { 'x/y': { category_name: 'X', group: '', depth: 2, attributes: [], shared: ['art_s', 'size_s', 'km_i', 'color_s'] } },
    shared_attributes: {
      art_s: { required: true, options: [{ value: 'a', text: 'A' }, { value: 'b', text: 'B' }, { value: 'sonstige', text: 'Sonstiges' }] },
      size_s: { required: true, options: [{ value: 's', text: 'S' }, { value: 'm', text: 'M' }] },
      km_i: { required: true, attribute_type: 'INT', unit: 'km' },
      color_s: { options: [{ value: 'red', text: 'Rot' }, { value: 'blue', text: 'Blau' }] },
    },
  } as unknown as Catalog;
  const attrs = attrsOf('x/y', required);

  it('a required field with no hint ends on the best option or the fallback, never empty', async () => {
    const bodies = mockAi('{}', '{}');
    const filled = await fillAttributes({ title: 'Ding' }, attrs, {}, cfg);
    expect(bodies).toHaveLength(2);
    expect(filled.values).toEqual({ art_s: 'sonstige' });
    // no fallback option for the size, and a number is never guessed: the form asks for them
    expect(filled.missingRequired).toEqual(['size_s', 'km_i']);
    expect(filled.error).toBeNull();
  });

  it('the second call carries only the still-empty choosable required fields and asks for a best guess', async () => {
    const bodies = mockAi('{"art_s":"a","color_s":"blue"}', '{"size_s":"m"}');
    const filled = await fillAttributes({ title: 'Ding' }, attrs, {}, cfg);
    expect(bodies).toHaveLength(2);
    expect(bodies[1].messages[0].content).toBe(SYSTEM_REQUIRED);
    expect(promptOf(bodies[1])).toContain('size_s (');
    expect(promptOf(bodies[1])).not.toContain('art_s');
    expect(promptOf(bodies[1])).not.toContain('color_s');
    expect(filled.values).toEqual({ art_s: 'a', color_s: 'blue', size_s: 'm' });
    expect(filled.missingRequired).toEqual(['km_i']);
  });

  it('no second call when every required field is filled', async () => {
    const bodies = mockAi('{"art_s":"a","size_s":"s","km_i":5000}');
    const filled = await fillAttributes({ title: 'Ding' }, attrs, {}, cfg);
    expect(bodies).toHaveLength(1);
    expect(filled.missingRequired).toEqual([]);
  });

  it('required fields left empty are reported when the AI call failed, without a made-up fallback', async () => {
    const bodies = mockAi(new Response('{}', { status: 402 }));
    const filled = await fillAttributes({ title: 'Ding' }, attrs, {}, cfg);
    expect(bodies).toHaveLength(1);
    expect(filled.error).toBe('limit');
    expect(filled.values).toEqual({});
    expect(filled.missingRequired).toEqual(['art_s', 'size_s', 'km_i']);
  });

  it('values already set are not asked for again', async () => {
    const bodies = mockAi('{"art_s":"b","size_s":"s","km_i":1}');
    const filled = await fillAttributes({ title: 'Ding' }, attrs, { art_s: 'a' }, cfg);
    expect(promptOf(bodies[0])).not.toContain('art_s');
    expect(filled.values.art_s).toBe('a');
  });
});

// The hard rule: whatever an AI answers, only values Kleinanzeigen offers survive.
describe('every applied value is offered by Kleinanzeigen', () => {
  const garbage: unknown[] = ['garbage', 'Sehr gut', 'sehr_gut', '44…', '', null, 7, 1e9, true, false, [], { a: 1 }, '1.5', '1.5,3', '-3', '65,5 m²', 'ca. 70', '1.2.3', '2026-05'];

  const optionKeys = (a: ResolvedAttribute, options: CatalogOption[] | undefined) =>
    new Set((options ?? []).flatMap((o) => [storedOptionValue(a.key, o), o.value]));

  // Independent re-check of every accepted value against what the form would offer.
  function offered(attrs: ResolvedAttribute[], values: Record<string, string>): string[] {
    const visible = new Map(visibleAttributes(attrs, values).map((a) => [shortKey(a.key), a]));
    const bad: string[] = [];
    for (const [key, value] of Object.entries(values)) {
      const own = visible.get(key);
      const pair = attrs.find((a) => a.yearKey && shortKey(a.yearKey) === key);
      const attr = own ?? (pair ? visible.get(shortKey(pair.key)) : undefined);
      if (!attr) { bad.push(`${key}: field not visible`); continue; }
      if (pair && !own) {
        const ok = attr.yearOptions?.length ? optionKeys(attr, attr.yearOptions).has(value) : /^\d{4}$/.test(value);
        if (!ok) bad.push(`${key}=${value}`);
      } else if (attr.type === 'boolean') {
        if (value !== 'true' && value !== 'false') bad.push(`${key}=${value}`);
      } else if (attr.type === 'number') {
        const ok = attr.numberKind === 'int' ? /^\d+$/.test(value) : /^\d+(\.\d+)?$/.test(value);
        if (!ok) bad.push(`${key}=${value}`);
      } else if (!optionKeys(attr, attr.options).has(value)) {
        bad.push(`${key}=${value}`);
      }
    }
    return bad;
  }

  it('holds in every category of the catalog for garbage, near misses and values of other fields or parents', () => {
    const problems: string[] = [];
    let accepted = 0;
    for (const id of Object.keys(catalog.categories)) {
      const attrs = attrsOf(id);
      const parts = attrs.flatMap((a) => [a.key, ...(a.yearKey ? [a.yearKey] : [])]);
      const everyOption = (a: ResolvedAttribute) => [
        ...(a.options ?? []), ...(a.yearOptions ?? []),
        ...Object.values(a.optionsBy ?? {}).flatMap((byValue) => Object.values(byValue).flat()),
      ];

      const answerSets: Array<Record<string, unknown>> = [];
      for (const bad of garbage) answerSets.push(Object.fromEntries(parts.map((k) => [k, bad])));
      // each field answered with an option of the previous field, and with every option of any of its parents' lists
      answerSets.push(Object.fromEntries(attrs.flatMap((a, i) => {
        const other = everyOption(attrs[(i + 1) % attrs.length])[0];
        return other ? [[a.key, other.value]] : [];
      })));
      for (let pick = 0; pick < 3; pick++) {
        answerSets.push(Object.fromEntries(attrs.flatMap((a) => {
          const all = everyOption(a);
          return all.length ? [[a.key, all[Math.min(pick * 7, all.length - 1)].value]] : [];
        })));
      }
      // brand-like text and plain numbers everywhere
      answerSets.push(Object.fromEntries(parts.map((k) => [k, 'Adidas Originals'])));
      answerSets.push(Object.fromEntries(parts.map((k) => [k, 2015])));

      for (const answers of answerSets) {
        const values = normalizeAttributes(answers, attrs);
        accepted += Object.keys(values).length;
        for (const bad of offered(attrs, values)) problems.push(`${id}: ${bad}`);
      }
    }
    expect(problems.slice(0, 10)).toEqual([]);
    // the check is not vacuous: real options and numbers were accepted along the way
    expect(accepted).toBeGreaterThan(20_000);
  });

  it('keeps a value of the chosen parent and drops the same value under another parent', () => {
    const consoles = attrsOf('161/279');
    const answers = { art_s: 'playstation', model_s: 'atari_2600' };
    expect(normalizeAttributes(answers, consoles)).toEqual({ art_s: 'playstation' });
    expect(normalizeAttributes({ art_s: 'atari', model_s: 'atari_2600' }, consoles)).toEqual({ art_s: 'atari', model_s: 'atari_2600' });
    expect(normalizeAttributes({ model_s: 'atari_2600' }, consoles)).toEqual({});
  });

  it('near misses of option text map to the option, near misses of values do not', () => {
    const attrs = attrsOf('161/279');
    expect(normalizeAttributes({ condition_s: 'Sehr gut' }, attrs)).toEqual({ condition_s: 'like_new' });
    expect(normalizeAttributes({ condition_s: 'sehr_gut' }, attrs)).toEqual({});
    expect(normalizeAttributes({ condition_s: 'LIKE_NEW' }, attrs)).toEqual({ condition_s: 'like_new' });
  });
});

describe('request budget', () => {
  it('asks nothing once the budget is spent and reports a timeout', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const filled = await fillAttributes({ title: 'Wohnung', budget: createAiBudget(0) }, attrsOf('195/203'), {}, cfg);
    expect(spy).not.toHaveBeenCalled();
    expect(filled.error).toBe('timeout');
  });
});
