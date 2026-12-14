import { describe, it, expect } from 'vitest';
import { optionalNumber, numberOrZero } from '../form-number';

describe('optionalNumber', () => {
  it.each(['', '   ', null, undefined, 'abc', NaN])('maps %j to null', (raw) => {
    expect(optionalNumber(raw)).toBeNull();
  });

  it.each([['7', 7], [7, 7], ['0', 0], [0, 0], ['2.5', 2.5]] as const)('maps %j to %j', (raw, expected) => {
    expect(optionalNumber(raw)).toBe(expected);
  });
});

describe('numberOrZero', () => {
  it.each(['', null, undefined, 'abc', NaN])('maps %j to 0', (raw) => {
    expect(numberOrZero(raw)).toBe(0);
  });

  it('keeps a typed number', () => {
    expect(numberOrZero('3')).toBe(3);
    expect(numberOrZero(4)).toBe(4);
  });
});
