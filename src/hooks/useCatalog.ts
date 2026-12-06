'use client';

import { useEffect, useState } from 'react';
import { loadCatalog, loadedCatalog } from '@/lib/ads/category-attributes-client';
import type { Catalog } from '@/types/catalog';

/** The category catalog once loaded; null meanwhile. `enabled: false` does not start loading (the file is large). */
export function useCatalog(enabled = true): Catalog | null {
  const [catalog, setCatalog] = useState<Catalog | null>(loadedCatalog);

  useEffect(() => {
    if (catalog || !enabled) return;
    let live = true;
    loadCatalog().then((c) => { if (live) setCatalog(c); }).catch(() => {});
    return () => { live = false; };
  }, [catalog, enabled]);

  return catalog;
}
