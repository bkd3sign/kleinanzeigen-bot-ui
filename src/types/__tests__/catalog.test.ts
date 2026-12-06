import { describe, it, expect } from 'vitest';
import sample from './fixtures/catalog-sample.json';
import type { Catalog } from '../catalog';

describe('catalog types', () => {
  it('accept the exporter output', () => {
    const catalog: Catalog = sample;
    const rules = catalog.categories['195/203'].rules;
    expect(rules).toBeDefined();
    expect(Object.keys(catalog.category_rules ?? {})).toContain(rules);
    expect(catalog.categories['210/216/bmw/3er'].depth).toBe(4);
    expect(catalog.categories['161/173/apple'].category_name).toContain('Apple');
  });
});
