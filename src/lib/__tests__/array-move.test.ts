import { describe, it, expect } from 'vitest';
import { moveItem } from '../array-move';

describe('moveItem', () => {
  it('moves an element forward and backward', () => {
    const list = ['a', 'b', 'c', 'd'];
    expect(moveItem(list, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(list, 3, 0)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('returns a new array for the same index', () => {
    const list = ['a', 'b', 'c', 'd'];
    expect(moveItem(list, 1, 1)).toEqual(list);
    expect(moveItem(list, 1, 1)).not.toBe(list);
  });

  it('returns an unchanged copy for out-of-range indices', () => {
    const list = ['a', 'b'];
    expect(moveItem(list, -1, 0)).toEqual(list);
    expect(moveItem(list, 0, 5)).toEqual(list);
    expect(moveItem(list, 9, 0)).toEqual(list);
    expect(moveItem(list, 9, 0)).not.toBe(list);
  });
});
