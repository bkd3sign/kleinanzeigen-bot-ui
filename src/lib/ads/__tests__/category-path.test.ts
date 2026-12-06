import { describe, it, expect } from 'vitest';
import { categoryLabel, humanizeCategoryValue } from '../category-path';

const names: Record<string, string> = { '161/227/nintendo': 'Nintendo Spiele', '161/227': 'Videospiele' };
const nameOf = (id: string) => names[id];

describe('category paths', () => {
  it('turns bot values into words', () => {
    expect(humanizeCategoryValue('nintendo_switch_1')).toBe('Nintendo Switch 1');
    expect(humanizeCategoryValue('wii_u')).toBe('Wii U');
  });

  it('labels a level the catalog does not know with its known parent', () => {
    expect(categoryLabel('161/227/nintendo', nameOf)).toBe('Nintendo Spiele');
    expect(categoryLabel('161/227/nintendo/nintendo_switch_1', nameOf)).toBe('Nintendo Spiele > Nintendo Switch 1');
    expect(categoryLabel('161/227/sega/mega_drive', nameOf)).toBe('Videospiele > Sega > Mega Drive');
    expect(categoryLabel('999/1', nameOf)).toBeNull();
  });
});
