import { describe, it, expect } from 'vitest';
import { hasUsableKaChips } from '../usable-chips';

const leaf = { id: '161/173/apple', level: null, label: 'Apple' };
const level = { id: null, level: '161/173', label: 'Smartphones' };
const grey = { id: null, level: null, label: 'Unbekannt' };

describe('hasUsableKaChips', () => {
  it('counts chips that end on a leaf or on a level', () => {
    expect(hasUsableKaChips({ suggestions: [grey, leaf] })).toBe(true);
    expect(hasUsableKaChips({ suggestions: [level] })).toBe(true);
  });

  it('does not count grey chips, an empty list or nothing', () => {
    expect(hasUsableKaChips({ suggestions: [grey, grey] })).toBe(false);
    expect(hasUsableKaChips({ suggestions: [] })).toBe(false);
    expect(hasUsableKaChips(null)).toBe(false);
    expect(hasUsableKaChips(undefined)).toBe(false);
  });
});
