// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { Catalog } from '@/types/catalog';
import { categoryIconPaths, FALLBACK_CATEGORY_ICON, TOP_LEVEL_ICON_IDS } from '../category-icons';

const catalog = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), 'public/data/category_attributes.json'), 'utf8'),
) as Catalog;
const topLevel = Object.keys(catalog.categories).filter((id) => !id.includes('/'));

describe('categoryIconPaths', () => {
  it('every top-level category of the catalog has its own icon', () => {
    expect(topLevel.length).toBeGreaterThan(0);
    for (const id of topLevel) {
      expect(TOP_LEVEL_ICON_IDS).toContain(id);
      expect(categoryIconPaths(id, catalog.categories[id].category_name)).not.toBe(FALLBACK_CATEGORY_ICON);
    }
  });

  it('the map has no ID the catalog lacks', () => {
    for (const id of TOP_LEVEL_ICON_IDS) expect(topLevel).toContain(id);
  });

  it('deeper rows take the icon of their top-level category', () => {
    expect(categoryIconPaths('210/216', 'Autos')).toBe(categoryIconPaths('210', 'Auto, Rad & Boot'));
  });

  it('a keyword in the name gives a better icon, only on deeper rows', () => {
    expect(categoryIconPaths('161/x', 'Audio & Hifi')).not.toBe(categoryIconPaths('161', 'Elektronik'));
    expect(categoryIconPaths('161/x', 'Smartwatches')[0]).toMatch(/^M12 8v4l3 3/);
    expect(categoryIconPaths('161', 'Audio')).toBe(categoryIconPaths('161', 'Elektronik'));
  });

  it('an unknown ID falls back', () => {
    expect(categoryIconPaths('nope', 'Etwas')).toBe(FALLBACK_CATEGORY_ICON);
  });
});
