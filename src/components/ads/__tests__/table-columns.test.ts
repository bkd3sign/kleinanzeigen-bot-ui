import { describe, expect, it } from 'vitest';
import { AD_COLUMNS, AD_COLUMN_GROUPS, DEFAULT_HIDDEN_COLUMNS, NEW_COLUMN_KEYS, canHideColumn, isValidColumnKey, parseHiddenColumns, parseColumnOrder } from '../table-columns';

describe('table columns', () => {
  it('lists every toggleable column with a label', () => {
    expect(AD_COLUMNS.length).toBe(24);
    for (const col of AD_COLUMNS) {
      expect(col.label.trim()).not.toBe('');
    }
  });

  it('accepts known keys and rejects unknown ones', () => {
    expect(isValidColumnKey('price')).toBe(true);
    expect(isValidColumnKey('title')).toBe(false); // always-on column, never toggleable
    expect(isValidColumnKey('nope')).toBe(false);
  });

  it('parses a stored list, drops unknown keys, hides keys the choice cannot know about', () => {
    expect(parseHiddenColumns('["price","status"]')).toEqual(['price', 'status', ...NEW_COLUMN_KEYS]);
    expect(parseHiddenColumns('["price","removed_column"]')).toEqual(['price', ...NEW_COLUMN_KEYS]);
    expect(parseHiddenColumns('["title"]')).toEqual([...NEW_COLUMN_KEYS]); // title is not toggleable
    // an explicit empty store means "all visible" — for the keys that existed when it was saved
    expect(parseHiddenColumns('[]')).toEqual([...NEW_COLUMN_KEYS]);
  });

  it('keeps the columns the user turned on once the known list has them', () => {
    const known = AD_COLUMNS.map((c) => c.key);
    expect(parseHiddenColumns('["price"]', known)).toEqual(['price']);
    // a choice saved with the newcomers can show them: 'gap' visible stays visible
    expect(parseHiddenColumns('[]', known)).toEqual([]);
  });

  it('falls back to the default hidden columns when no store exists or it is malformed', () => {
    expect(parseHiddenColumns(null)).toEqual(DEFAULT_HIDDEN_COLUMNS);
    expect(parseHiddenColumns('not json')).toEqual(DEFAULT_HIDDEN_COLUMNS);
    expect(parseHiddenColumns('{"a":1}')).toEqual(DEFAULT_HIDDEN_COLUMNS);
  });

  it('allows hiding while other data columns stay visible', () => {
    expect(canHideColumn('price', [])).toBe(true);
    expect(canHideColumn('price', ['category'])).toBe(true);
  });

  it('refuses to hide the last visible data column', () => {
    const hiddenAllButPrice = AD_COLUMNS.filter((c) => c.key !== 'price').map((c) => c.key);
    expect(canHideColumn('price', hiddenAllButPrice)).toBe(false);
    // while a column is hidden, the guard about hiding it again is irrelevant (the UI only unhides)
    expect(canHideColumn('price', [...hiddenAllButPrice, 'price'])).toBe(false);
  });

  it('groups cover every column exactly once', () => {
    const grouped = AD_COLUMN_GROUPS.flatMap((g) => g.keys);
    const sorted = [...grouped].sort();
    expect(sorted).toEqual([...AD_COLUMNS.map((c) => c.key)].sort());
  });
});
describe('column order', () => {
  const defaults = AD_COLUMNS.map((c) => c.key);

  it('returns null for absent or malformed stored orders', () => {
    expect(parseColumnOrder(null)).toBeNull();
    expect(parseColumnOrder('not json')).toBeNull();
    expect(parseColumnOrder('{"a":1}')).toBeNull();
  });

  it('drops unknown keys and appends missing ones in default order', () => {
    expect(parseColumnOrder('["status","price","gone_column"]'))
      .toEqual(['status', 'price', ...defaults.filter((k) => k !== 'status' && k !== 'price')]);
    // an old store without newer columns still shows them (appended at the end)
    expect(parseColumnOrder('["price"]')).toEqual(['price', ...defaults.filter((k) => k !== 'price')]);
  });

  it('keeps a full stored order as-is', () => {
    expect(parseColumnOrder(JSON.stringify(defaults))).toEqual(defaults);
  });
});
