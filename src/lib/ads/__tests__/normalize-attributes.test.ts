import { readFileSync } from 'fs';
import path from 'path';
import { describe, it, expect } from 'vitest';
import { needsDisplayText, translateAttrValues } from '../normalize-attributes';
import type { Catalog, CatalogOption } from '@/types/catalog';

function opt(value: string, text: string): CatalogOption {
  return { value, text };
}

const brandOpts: CatalogOption[] = [
  opt('jack_jones', 'Jack & Jones'),
  opt('levis', "Levi's"),
  opt('soliver', 'S.Oliver'),
  opt('asics', 'ASICS'),
  opt('sonstige', 'Sonstige'),
];

const artOpts: CatalogOption[] = [
  opt('hemden', 'Hemden'),
  opt('shirts', 'Shirts'),
  opt('hosen', 'Hosen'),
];

const conditionOpts: CatalogOption[] = [
  opt('new', 'Neu'),
  opt('like_new', 'Sehr Gut'),
  opt('ok', 'Gut'),
];

const catData = {
  categories: {
    '153/160/hemden': {
      category_name: 'Herren > Hemden',
      shared: ['kleidung_herren.brand_s'],
      attributes: [
        { attribute_key: 'kleidung_herren.art_s', options: artOpts },
        { attribute_key: 'kleidung_herren.condition_s', options: conditionOpts },
      ],
    },
    '153/160/hosen': {
      category_name: 'Herren > Hosen',
      shared: [],
      attributes: [
        { attribute_key: 'kleidung_herren.art_s', options: artOpts },
      ],
    },
  },
  shared_attributes: {
    'kleidung_herren.brand_s': { options: brandOpts },
  },
} as unknown as Catalog;

describe('needsDisplayText', () => {
  it('returns true for brand_s with mismatch options', () => {
    expect(needsDisplayText('brand_s', brandOpts)).toBe(true);
  });

  it('returns true for marke_s with mismatch options', () => {
    const markeOpts = [opt('bmw', 'BMW'), opt('rolls_royce', 'Rolls-Royce')];
    expect(needsDisplayText('marke_s', markeOpts)).toBe(true);
  });

  it('returns false for brand_s when all options normalize identically', () => {
    const simpleOpts = [opt('asics', 'ASICS'), opt('sonstige', 'Sonstige')];
    expect(needsDisplayText('brand_s', simpleOpts)).toBe(false);
  });

  it('returns false for art_s even with mismatch options', () => {
    const opts = [opt('hemden', 'Hemden')];
    expect(needsDisplayText('art_s', opts)).toBe(false);
  });

  it('returns false for condition_s', () => {
    expect(needsDisplayText('condition_s', conditionOpts)).toBe(false);
  });

  it('returns false for color_s', () => {
    expect(needsDisplayText('color_s', [opt('blau', 'Blau')])).toBe(false);
  });

  it('returns false for groesse_s', () => {
    expect(needsDisplayText('groesse_s', [opt('s', 'S')])).toBe(false);
  });
});

describe('translateAttrValues', () => {
  it('translates brand_s API value to display text via shared attr', () => {
    const result = translateAttrValues(
      { brand_s: 'jack_jones', art_s: 'hemden', condition_s: 'like_new' },
      '153/160/hemden',
      catData,
    );
    expect(result.brand_s).toBe('Jack & Jones');
    expect(result.art_s).toBe('hemden');
    expect(result.condition_s).toBe('like_new');
  });

  it('translates brand_s with special apostrophe', () => {
    const result = translateAttrValues({ brand_s: 'levis' }, '153/160/hemden', catData);
    expect(result.brand_s).toBe("Levi's");
  });

  it('translates brand_s with dot', () => {
    const result = translateAttrValues({ brand_s: 'soliver' }, '153/160/hemden', catData);
    expect(result.brand_s).toBe('S.Oliver');
  });

  it('is idempotent — already-correct display text is not double-translated', () => {
    const result = translateAttrValues(
      { brand_s: 'Jack & Jones' },
      '153/160/hemden',
      catData,
    );
    expect(result.brand_s).toBe('Jack & Jones');
  });

  it('leaves art_s and condition_s untouched (not text-search comboboxes)', () => {
    const result = translateAttrValues(
      { art_s: 'hemden', condition_s: 'like_new' },
      '153/160/hemden',
      catData,
    );
    expect(result.art_s).toBe('hemden');
    expect(result.condition_s).toBe('like_new');
  });

  it('translates brand_s to display text even when normalize(value)==normalize(text), because set contains other mismatches', () => {
    // asics→ASICS: normalize both to "asics", still translated because jack_jones triggers needsDisplayText
    const result = translateAttrValues({ brand_s: 'asics' }, '153/160/hemden', catData);
    expect(result.brand_s).toBe('ASICS');
  });

  it('returns attrs unchanged for unknown category', () => {
    const result = translateAttrValues(
      { brand_s: 'jack_jones' },
      'unknown/category',
      catData,
    );
    expect(result.brand_s).toBe('jack_jones');
  });

  it('returns attrs unchanged when brand_s value has no matching option', () => {
    const result = translateAttrValues(
      { brand_s: 'unknown_brand' },
      '153/160/hemden',
      catData,
    );
    expect(result.brand_s).toBe('unknown_brand');
  });

  it('does not translate inline art_s attribute (not a combobox)', () => {
    const result = translateAttrValues(
      { art_s: 'hemden', brand_s: 'jack_jones' },
      '153/160/hemden',
      catData,
    );
    expect(result.art_s).toBe('hemden');
    expect(result.brand_s).toBe('Jack & Jones');
  });

  it('handles category with no special_attributes gracefully', () => {
    const result = translateAttrValues(
      { art_s: 'hosen' },
      '153/160/hosen',
      catData,
    );
    expect(result.art_s).toBe('hosen');
  });

  it('does not mutate the original attrs object', () => {
    const input = { brand_s: 'jack_jones', art_s: 'hemden' };
    translateAttrValues(input, '153/160/hemden', catData);
    expect(input.brand_s).toBe('jack_jones');
  });
});

describe('real catalog file', () => {
  const real = JSON.parse(
    readFileSync(path.join(process.cwd(), 'public', 'data', 'category_attributes.json'), 'utf-8'),
  ) as Catalog;

  it('brand display text survives the new catalog', () => {
    const ref = 'kleidung_damen.brand_s';
    const first = real.shared_attributes[ref].options![0];
    const id = Object.keys(real.categories).find(
      (k) => k.startsWith('153/') && real.categories[k].shared?.includes(ref),
    )!;
    expect(id).toBeTruthy();
    expect(first.value).not.toBe(first.text);
    expect(translateAttrValues({ brand_s: first.value }, id, real).brand_s).toBe(first.text);
  });

  it('legacy alias targets exist in the new catalog', () => {
    const src = readFileSync(path.join(process.cwd(), 'src', 'lib', 'bot', 'legacy', 'category-aliases.ts'), 'utf-8');
    const block = src.slice(src.indexOf('LEGACY_CATEGORY_ALIASES'), src.indexOf('\n};'));
    const targets = [...block.matchAll(/:\s*'([^']+)'/g)].map((m) => m[1]);
    expect(targets.length).toBeGreaterThan(100);
    const missing = targets.filter((t) => !Object.hasOwn(real.categories, t));
    expect(missing).toEqual([]);
  });
});
