// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { Catalog } from '@/types/catalog';
import {
  buildPickerCatalog,
  INITIAL_PICKER_STATE,
  pickerKey,
  pickerColumns,
  pickerSearch,
  searchNav,
  splitMatches,
  MAX_SEARCH_RESULTS,
  pickerSuggestion,
  reducePicker,
  resolveOpenRequest,
} from '../category-picker';
import { levelSegments } from '../category-steps';

const catalog = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'public/data/category_attributes.json'), 'utf8'),
) as Catalog;
const picker = buildPickerCatalog(catalog.categories);

describe('levelSegments', () => {
  it('counts the ID parts of one level', () => {
    expect(levelSegments('')).toBe(1);
    expect(levelSegments('161')).toBe(2);
    expect(levelSegments('210/216/bmw')).toBe(4);
  });
});

describe('pending leaf', () => {
  const selected = reducePicker(picker, { within: '210/216/bmw', pending: '210/216/bmw/3er', query: '' }, { type: 'select', leaf: '210/216/bmw/3er' });

  it('is dropped when the query changes', () => {
    expect(reducePicker(picker, selected, { type: 'search', query: 'x' }).pending).toBeNull();
  });

  it('is dropped by the back step, also the one that only clears a search', () => {
    expect(reducePicker(picker, selected, { type: 'back' }).pending).toBeNull();
    const searching = { ...selected, query: '3er' };
    expect(reducePicker(picker, searching, { type: 'back' })).toMatchObject({ query: '', pending: null, within: '210/216/bmw' });
  });

  it('stays when the same query is set again', () => {
    expect(reducePicker(picker, { ...selected, query: '3er' }, { type: 'search', query: '3er' }).pending).toBe('210/216/bmw/3er');
  });
});

describe('pickerKey', () => {
  const base = { isOpen: false, hasValue: false, hasPending: false, onInput: true };

  it('Enter in an input never submits the form', () => {
    for (const isOpen of [false, true]) {
      for (const hasPending of [false, true]) {
        expect(pickerKey('Enter', { ...base, isOpen, hasPending }).prevent, `${isOpen}/${hasPending}`).toBe(true);
      }
    }
  });

  it('Enter opens a closed panel and applies a pending leaf in an open one', () => {
    expect(pickerKey('Enter', base).action).toBe('open');
    expect(pickerKey('Enter', { ...base, isOpen: true, hasPending: true }).action).toBe('apply');
    expect(pickerKey('Enter', { ...base, isOpen: true }).action).toBeNull();
  });

  it('Enter on a button is left to the button', () => {
    expect(pickerKey('Enter', { ...base, isOpen: true, onInput: false })).toEqual({ action: null, prevent: false });
  });

  it('Backspace clears the closed field only', () => {
    expect(pickerKey('Backspace', { ...base, hasValue: true }).action).toBe('clear');
    expect(pickerKey('Backspace', { ...base, isOpen: true, hasValue: true }).action).toBeNull();
    expect(pickerKey('Backspace', base).action).toBeNull();
  });
});

describe('resolveOpenRequest', () => {
  it('opens for a new signal and marks it handled', () => {
    expect(resolveOpenRequest(2, 1, false)).toEqual({ handled: 2, open: true });
  });

  it('a signal that arrives while the panel is open is consumed without resetting the user', () => {
    expect(resolveOpenRequest(2, 1, true)).toEqual({ handled: 2, open: false });
  });

  it('an already handled signal does nothing', () => {
    expect(resolveOpenRequest(2, 2, false)).toEqual({ handled: 2, open: false });
  });
});

describe('pickerColumns', () => {
  it('the first level alone for a fresh state, no option active', () => {
    const cols = pickerColumns(picker, INITIAL_PICKER_STATE);
    expect(cols).toHaveLength(1);
    expect(cols[0].title).toBe('Hauptkategorie');
    expect(cols[0].options.some((o) => o.label === 'Auto, Rad & Boot')).toBe(true);
    expect(cols[0].options.some((o) => o.active)).toBe(false);
  });

  it('one column per level of the path, the path active, a leaf pending in the last', () => {
    const cols = pickerColumns(picker, { within: '210/216/bmw', pending: '210/216/bmw/3er', query: '' });
    expect(cols.map((c) => c.title)).toEqual(['Hauptkategorie', 'Unterkategorie', 'Bereich / Typ', 'Rubrik / Detail']);
    expect(cols.map((c) => c.options.find((o) => o.active)?.prefix)).toEqual(['210', '210/216', '210/216/bmw', '210/216/bmw/3er']);
  });

  it('counts the categories below a non-leaf option and none for a leaf', () => {
    const cols = pickerColumns(picker, { within: '210/216/bmw', pending: null, query: '' });
    const autos = cols[1].options.find((o) => o.prefix === '210/216');
    expect(autos?.count).toBeGreaterThan(0);
    expect(cols[3].options.every((o) => o.leaf !== null && o.count === null)).toBe(true);
    expect(cols[3].options.length).toBeGreaterThan(0);
  });
});

describe('pickerSuggestion', () => {
  it('names each known level and reaches a leaf', () => {
    expect(pickerSuggestion(picker, '210/216/bmw/3er')).toMatchObject({ leaf: '210/216/bmw/3er' });
    expect(pickerSuggestion(picker, '210/216/bmw/3er')?.labels).toHaveLength(4);
  });

  it('a level is no leaf; an unknown tail is dropped', () => {
    expect(pickerSuggestion(picker, '210/216/nicht-vorhanden')).toEqual({ labels: expect.any(Array), leaf: null });
    expect(pickerSuggestion(picker, '210/216/nicht-vorhanden')?.labels).toHaveLength(2);
  });

  it('nothing known, nothing suggested', () => {
    expect(pickerSuggestion(picker, '')).toBeNull();
    expect(pickerSuggestion(picker, 'nope')).toBeNull();
  });
});

describe('pickerSearch', () => {
  const entry = (name: string) => ({ category_name: name }) as never;
  const small = buildPickerCatalog({
    '1': entry('Elektronik'),
    '1/2': entry('Elektronik > Wearables'),
    '1/2/3': entry('Elektronik > Wearables > Watchbänder'),
    '1/2/4': entry('Elektronik > Wearables > Apple Watch'),
    '1/2/5': entry('Elektronik > Wearables > Smartwatches'),
    '3': entry('Uhren'),
    '3/1': entry('Uhren > Watch Zubehör'),
    '3/1/1': entry('Uhren > Watch Zubehör > Ersatzteile'),
    '3/2': entry('Uhren > Watch'),
  });

  it('ranks name start, word start, name contains, path only; alphabetical within a rank', () => {
    // Display order: the groups are ordered by their best hit, the hits keep their rank inside a group.
    const hits = pickerSearch(small, 'watch')!.flat;
    expect(hits.map((h) => [h.name, h.rank])).toEqual([
      ['Watch', 0],
      ['Ersatzteile', 3],
      ['Watchbänder', 0],
      ['Apple Watch', 1],
      ['Smartwatches', 2],
    ]);
  });

  it('groups by top-level category, ordered by the best hit', () => {
    const search = pickerSearch(small, 'Watch')!;
    expect(search.groups.map((g) => [g.label, g.hits.length])).toEqual([['Uhren', 2], ['Elektronik', 3]]);
    expect(search.total).toBe(5);
    expect(search.hidden).toBe(0);
  });

  it('an empty query finds nothing to show', () => {
    expect(pickerSearch(small, '  ')).toBeNull();
  });

  it('cuts at the cap and reports the rest', () => {
    const search = pickerSearch(picker, 'e')!;
    expect(search.flat).toHaveLength(MAX_SEARCH_RESULTS);
    expect(search.hidden).toBe(search.total - MAX_SEARCH_RESULTS);
    expect(search.hidden).toBeGreaterThan(0);
  });

  it('finds a model across brands', () => {
    const leaves = pickerSearch(picker, '3er')!.flat.map((h) => h.leaf);
    expect(leaves).toContain('210/216/bmw/3er');
  });
});

describe('splitMatches', () => {
  it('marks every occurrence, case-insensitive, keeping the original case', () => {
    expect(splitMatches('Watch Smartwatch', 'WATCH')).toEqual([
      { text: 'Watch', match: true },
      { text: ' Smart', match: false },
      { text: 'watch', match: true },
    ]);
  });

  it('no match or empty query gives the text plain', () => {
    expect(splitMatches('Audio', 'xyz')).toEqual([{ text: 'Audio', match: false }]);
    expect(splitMatches('Audio', ' ')).toEqual([{ text: 'Audio', match: false }]);
  });
});

describe('searchNav', () => {
  const flat = ['a', 'b', 'c'];

  it('arrows walk the results and wrap', () => {
    expect(searchNav('ArrowDown', { flat, active: 'a', pending: null })).toEqual({ active: 'b', action: null, prevent: true });
    expect(searchNav('ArrowDown', { flat, active: 'c', pending: null }).active).toBe('a');
    expect(searchNav('ArrowUp', { flat, active: 'a', pending: null }).active).toBe('c');
    expect(searchNav('ArrowDown', { flat, active: null, pending: null }).active).toBe('a');
  });

  it('arrows without results are left alone', () => {
    expect(searchNav('ArrowDown', { flat: [], active: null, pending: null }).prevent).toBe(false);
  });

  it('Enter marks the highlighted result, a second Enter applies it', () => {
    expect(searchNav('Enter', { flat, active: 'b', pending: null })).toEqual({ active: 'b', action: 'select', prevent: true });
    expect(searchNav('Enter', { flat, active: 'b', pending: 'b' })).toEqual({ active: 'b', action: 'apply', prevent: true });
  });

  it('Enter with nothing highlighted or pending does nothing but never submits the form', () => {
    expect(searchNav('Enter', { flat: [], active: null, pending: null })).toEqual({ active: null, action: null, prevent: true });
  });
});
