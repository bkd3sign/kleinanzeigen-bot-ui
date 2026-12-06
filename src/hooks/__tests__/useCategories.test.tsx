import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('@/lib/ads/category-attributes-client', () => ({
  loadCatalog: async () => ({ categories: { '161/175': { category_name: 'Elektronik > Audio & Hifi' } } }),
}));

import { useCategoryName, unknownCategoryTitle, UNKNOWN_CATEGORY } from '../useCategories';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLElement;
let names: string[] = [];

function Probe() {
  const leaf = useCategoryName();
  const full = useCategoryName('full');
  names = [leaf('161/175'), full('161/175'), leaf('161/175/kopfhoerer_kopfhoerer'), leaf(undefined), leaf('Autos')];
  return null;
}

afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('useCategoryName', () => {
  it('names a known category, and a removed one „Unbekannte Kategorie“ instead of its raw id', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root.render(<Probe />); });
    expect(names).toEqual(['Audio & Hifi', 'Elektronik > Audio & Hifi', UNKNOWN_CATEGORY, '', 'Autos']);
  });

  it('shows values as they are when the catalog fails to load', async () => {
    vi.resetModules();
    vi.doMock('@/lib/ads/category-attributes-client', () => ({ loadCatalog: async () => { throw new Error('offline'); } }));
    // Dynamic: the hook keeps a module-level cache, so a failing load needs a fresh module instance.
    const fresh = await import('../useCategories');
    let shown = '';
    function Failing() {
      shown = fresh.useCategoryName()('161/175/kopfhoerer');
      return null;
    }
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => { root.render(<Failing />); });
    expect(shown).toBe('161/175/kopfhoerer');
  });
});

describe('unknownCategoryTitle', () => {
  it('puts the id into the tooltip only for the unknown-category label', () => {
    expect(unknownCategoryTitle(UNKNOWN_CATEGORY, '161/175/x')).toBe('161/175/x');
    expect(unknownCategoryTitle('Audio & Hifi', '161/175')).toBeUndefined();
    expect(unknownCategoryTitle(UNKNOWN_CATEGORY, undefined)).toBeUndefined();
  });
});
