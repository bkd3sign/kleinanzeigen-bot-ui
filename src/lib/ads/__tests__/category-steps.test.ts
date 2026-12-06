import { describe, it, expect } from 'vitest';
import sample from '@/types/__tests__/fixtures/catalog-sample.json';
import type { Catalog, CatalogEntry } from '@/types/catalog';
import { FIRST_STEP_SEGMENTS, leafIds, nextChoices, parseChoiceNumber } from '../category-steps';

const catalog: Catalog = sample;
const categories = catalog.categories;

describe('category steps', () => {
  it('first step offers the areas', () => {
    const choices = nextChoices(categories, leafIds(categories), '', FIRST_STEP_SEGMENTS);
    expect(FIRST_STEP_SEGMENTS).toBe(1);
    expect(choices.length).toBeLessThanOrEqual(15);
    expect(choices.map((c) => c.label)).toEqual(['Elektronik', 'Immobilien', 'Auto, Rad & Boot']);
    expect(choices.map((c) => c.prefix)).toEqual(['161', '195', '210']);
    // No category below an area is offered yet.
    expect(choices.every((c) => c.leaf === null)).toBe(true);
  });

  it('only leaves end the walk', () => {
    const leaves = leafIds(categories);
    expect(leaves).not.toContain('161/173');
    expect(leaves).not.toContain('210/216/bmw');
    expect(leaves).toContain('210/216/bmw/3er');
    expect(leaves).toContain('161/173/apple');
  });

  it('labels a level with its own name and ends on the leaf', () => {
    const leaves = leafIds(categories);
    const second = nextChoices(categories, leaves, '161', 2);
    expect(second).toEqual([{ prefix: '161/173', label: 'Smartphones', leaf: null }]);
    const third = nextChoices(categories, leaves, '161/173', 3);
    expect(third.find((c) => c.prefix === '161/173/apple')).toEqual({ prefix: '161/173/apple', label: 'Apple', leaf: '161/173/apple' });
    // A level that is a leaf of its own ends there.
    expect(nextChoices(categories, leaves, '195', 2)).toEqual([{ prefix: '195/203', label: 'Mietwohnungen', leaf: '195/203' }]);
  });

  it('works with the old flat file', () => {
    const flat: Record<string, CatalogEntry> = {};
    for (const [id, name] of [['102/110/barkeeper', 'Barkeeper'], ['102/110/koch', 'Koch'], ['102/115/kellner', 'Kellner']]) {
      flat[id] = { category_name: name, group: '', depth: 3, attributes: [] };
    }
    const leaves = leafIds(flat);
    expect(leaves).toEqual(Object.keys(flat));
    const reached: string[] = [];
    for (const target of leaves) {
      let within = '';
      let segments = FIRST_STEP_SEGMENTS;
      for (let step = 0; step < 6; step++) {
        const pick = nextChoices(flat, leaves, within, segments).find((c) => target === c.prefix || target.startsWith(`${c.prefix}/`));
        if (!pick) break;
        if (pick.leaf) { reached.push(pick.leaf); break; }
        within = pick.prefix;
        segments = within.split('/').length + 1;
      }
    }
    expect(reached).toEqual(leaves);
  });
});

describe('parseChoiceNumber', () => {
  it('reads a clear number and refuses everything else', () => {
    expect(parseChoiceNumber('3', 10)).toBe(3);
    expect(parseChoiceNumber('Nr. 3', 10)).toBe(3);
    expect(parseChoiceNumber(' 3.\n', 10)).toBe(3);
    expect(parseChoiceNumber('0', 10)).toBeNull();
    expect(parseChoiceNumber('12', 10)).toBeNull();
    expect(parseChoiceNumber('3 oder 4', 10)).toBeNull();
    expect(parseChoiceNumber('', 10)).toBeNull();
    expect(parseChoiceNumber('Elektronik', 10)).toBeNull();
  });
});
