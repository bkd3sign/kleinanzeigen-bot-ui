'use client';

import { useEffect, useState, useCallback } from 'react';
import { loadCatalog } from '@/lib/ads/category-attributes-client';
import { isCategoryId } from '@/lib/ads/catalog-check';

let cache: Map<string, string> | null = null;
let loadPromise: Promise<Map<string, string>> | null = null;

async function loadMap(): Promise<Map<string, string>> {
  if (cache) return cache;
  if (loadPromise) return loadPromise;
  loadPromise = loadCatalog()
    .then((data) => {
      const map = new Map<string, string>();
      for (const [id, entry] of Object.entries(data.categories)) {
        map.set(id, entry.category_name);
      }
      cache = map;
      return map;
    })
    .catch(() => new Map<string, string>());
  return loadPromise;
}

/** What a category id the catalog no longer has is called; the id itself goes into a tooltip (`unknownCategoryTitle`). */
export const UNKNOWN_CATEGORY = 'Unbekannte Kategorie';

/** Tooltip for a category name: the raw id, but only when the name is the unknown-category label. */
export function unknownCategoryTitle(name: string, id: string | undefined | null): string | undefined {
  return name === UNKNOWN_CATEGORY && id ? id : undefined;
}

/**
 * Returns a function resolving category IDs to names. An ID missing from the catalog is UNKNOWN_CATEGORY; non-ID values and
 * every value while the catalog is unavailable show as they are; the name is empty until the catalog has loaded.
 * mode 'leaf' (default): last segment only, e.g. "TV & Video"; mode 'full': breadcrumb, e.g. "Elektronik > TV & Video"
 */
export function useCategoryName(mode: 'leaf' | 'full' = 'leaf'): (id: string | undefined | null) => string {
  const [{ map, done }, setLoaded] = useState({ map: cache ?? new Map<string, string>(), done: cache !== null });

  useEffect(() => {
    if (cache) {
      setLoaded({ map: cache, done: true });
      return;
    }
    loadMap().then((m) => setLoaded({ map: m, done: true }));
  }, []);

  return useCallback(
    (id: string | undefined | null): string => {
      if (!id) return '';
      const full = map.get(id);
      if (full === undefined) {
        if (!done) return '';
        return map.size === 0 || !isCategoryId(id) ? id : UNKNOWN_CATEGORY;
      }
      return mode === 'full' ? full : (full.split(' > ').pop() ?? full);
    },
    [map, done, mode],
  );
}
