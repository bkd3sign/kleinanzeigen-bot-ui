import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import type { Catalog } from '@/types/catalog';

const catalog = JSON.parse(readFileSync('public/data/category_attributes.json', 'utf8')) as Catalog;
vi.mock('@/lib/ads/category-attributes-client', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  loadCatalog: async () => catalog,
}));

import { AttributeChips } from '../AttributeChips';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('AttributeChips missing required fields', () => {
  it('names a month/year pair once, by the pair label', async () => {
    await act(async () => { root.render(<AttributeChips attrs={{}} categoryId="210/216" />); });
    const text = host.textContent ?? '';
    expect(text).toContain('Erstzulassung:');
    expect(text).not.toContain('Erstzulassungsmonat');
    expect(text.match(/Erstzulassung:/g)).toHaveLength(1);
  });
});
